import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { spawnRuntime, runtimeSearchPath } from './runtime-launch.mjs';
import { runtimeSessionTitle } from '../shared/runtime-session-title.mjs';
import { missingNativeCheckpoint } from './runtime-history.mjs';
import { DshStreamRelay } from './dsh-stream-relay.mjs';

// Each operation has its own ACP process. History replay, permissions and model
// settings must never leak between two concurrently active workspaces.
class Connection {
  constructor(executable, cwd, receive, agent, live = false) {
    this.live = live;
    this.executable = executable;
    this.cwd = cwd;
    this.receive = receive;
    this.agent = agent;
    this.seq = 0;
    this.pending = new Map();
  }
  async initialize() {
    const proxyEnv = this.agent.proxyEnvironment ? await this.agent.proxyEnvironment() : {};
    if (this.live && this.agent.openGuidance) this.guidance = await this.agent.openGuidance().catch(() => null);
    if (this.closed) {
      this.guidance?.close();
      throw Error(this.agent.label + ' 连接已关闭');
    }
    this.child = spawnRuntime(this.executable, ['acp'], {
      cwd: this.cwd,
      env: { ...process.env, ...proxyEnv, PATH: runtimeSearchPath(), ...this.guidance?.env },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.child.once('error', (e) => this.close(e));
    this.child.once('close', () => this.close(Error(this.agent.label + ' 已退出')));
    this.child.stdin.on('error', (e) => this.close(e));
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      try {
        void this.accept(JSON.parse(line)).catch((e) => this.close(e));
      } catch {
        this.close(Error('Invalid ' + this.agent.label + ' ACP response'));
      }
    });
    const r = await this.rpc('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'wanwu-ai', version: '1' },
      clientCapabilities: this.agent.clientCapabilities || {},
    });
    if (r.protocolVersion !== 1) throw Error('Incompatible ' + this.agent.label + ' ACP version');
    this.capabilities = r.agentCapabilities || {};
  }
  send(packet) {
    if (!this.closed) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...packet }) + '\n');
  }
  async accept(m) {
    if (m.method) {
      const result = await this.receive(m.method, m.params || {});
      if (m.id != null)
        this.send(
          result === undefined
            ? { id: m.id, error: { code: -32601, message: 'Method not supported' } }
            : { id: m.id, result },
        );
      return;
    }
    const call = this.pending.get(m.id);
    if (!call) return;
    this.pending.delete(m.id);
    clearTimeout(call.timer);
    if (m.error)
      call.reject(
        Object.assign(Error(
          m.error.code === -32000 || /authentication required/i.test(m.error.message)
            ? this.agent.loginError
            : call.method + ' · ' + (m.error.data?.message || m.error.message),
        ), {acpCode: m.error.code}),
      );
    else call.resolve(m.result);
  }
  rpc(method, params) {
    if (this.closed) return Promise.reject(Error(this.agent.label + ' 已断开'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer =
        method === 'session/prompt'
          ? null
          : setTimeout(() => this.close(Error(this.agent.label + ' 请求超时：' + method)), 60000);
      this.pending.set(id, { method, resolve, reject, timer });
      this.send({ id, method, params });
    });
  }
  close(error = Error(this.agent.label + ' 连接已关闭')) {
    if (this.closed) return;
    this.closed = true;
    this.guidance?.close();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
    this.child?.stdin.destroy();
    this.child?.kill();
  }
}

class Transcript {
  constructor(prefix, emit, label, sessionId) {
    this.prefix = prefix;
    this.label = label;
    this.emit = emit;
    this.sequence = 0;
    this.tools = new Map();
    this.sessionId = sessionId;
    this.children = new Map();
  }
  activeSession(sessionId) {
    return sessionId === this.sessionId || this.children.get(sessionId)?.row.status === 'inProgress';
  }
  sessionUpdate(sessionId, update) {
    if (!this.activeSession(sessionId)) return;
    const childId = update.subagentSessionId;
    if (update.sessionUpdate === 'subagent_spawned') {
      if (typeof childId !== 'string' || !childId || childId === this.sessionId) return;
      const previous = this.children.get(childId);
      const callId = update._meta?.cursor?.toolCallId || childId;
      if (previous && (previous.parent !== sessionId || previous.callId === callId)) return;
      const row = {
        id: this.prefix + '-subagent-' + callId, kind: 'tool', role: 'system', activity: 'subagent',
        status: 'inProgress', label: update.name || 'Subagent', text: update.task || '', subagentResult: '',
      };
      this.children.set(childId, { parent: sessionId, callId, row, answer: '' });
      this.emit(row);
      return;
    }
    if (update.sessionUpdate === 'subagent_state_update') {
      const child = this.children.get(childId);
      if (!child || child.parent !== sessionId || (update._meta?.cursor?.toolCallId && update._meta.cursor.toolCallId !== child.callId)) return;
      const status = {
        completed: 'completed', failed: 'failed', cancelled: 'cancelled', disconnected: 'interrupted', running: 'inProgress',
      }[update.state];
      if (!status) return;
      child.row = { ...child.row, status, subagentResult: status === 'completed' ? child.answer : '', text: child.answer || child.row.text };
      this.emit(child.row);
      return;
    }
    if (sessionId === this.sessionId) return this.update(update);
    // Keep the child's final message separate from the parent's answer and from its internal steps.
    const child = this.children.get(sessionId);
    if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
      child.answer = ((child.newMessage ? '' : child.answer) + update.content.text).slice(-16000);
      child.newMessage = false;
    } else if (['tool_call', 'user_message_chunk', 'agent_thought_chunk'].includes(update.sessionUpdate)) {
      child.newMessage = true;
    }
  }
  flush() {
    if (!this.row) return;
    // Cursor can report a transport failure as a standalone assistant chunk
    // and still end the ACP prompt normally.
    const failed =
      this.label === 'Cursor' && this.row.role === 'assistant' &&
      /^\n\nError: (?:RetriableError: |\[unauthenticated\])/.test(this.row.text);
    if (failed) this.error = this.row.text.trim();
    this.emit({ ...this.row, status: failed ? 'failed' : 'completed' });
    this.row = null;
  }
  update(u) {
    const type = u.sessionUpdate;
    if (['agent_message_chunk', 'agent_thought_chunk', 'user_message_chunk'].includes(type)) {
      if (u.content?.type !== 'text' || !u.content.text) return;
      const thought = type === 'agent_thought_chunk',
        role = thought ? 'system' : type === 'user_message_chunk' ? 'user' : 'assistant';
      if (this.row?.role !== role) {
        this.flush();
        this.row = {
          id: this.prefix + '-' + ++this.sequence,
          kind: thought ? 'tool' : 'message',
          role,
          text: '',
          ...(thought ? { activity: 'reasoning', label: '思考摘要' } : {}),
        };
      }
      this.row.text += u.content.text;
      this.emit({ ...this.row, status: 'inProgress' });
    } else if (type === 'tool_call' || type === 'tool_call_update') {
      this.flush();
      const previous = this.tools.get(u.toolCallId);
      const row = {
        ...previous,
        id: this.prefix + '-tool-' + u.toolCallId,
        kind: 'tool',
        role: 'system',
        activity:
          { execute: 'command', edit: 'file', delete: 'file', move: 'file', think: 'reasoning' }[u.kind] ||
          u.kind ||
          previous?.activity ||
          'tool',
        label: u.title || previous?.label || this.label,
        status: u.status || previous?.status || 'pending',
        paths: u.locations?.map((location) => location.path).filter(Boolean) || previous?.paths,
        text:
          u.content
            ?.map((c) => c.content?.text || c.path || '')
            .filter(Boolean)
            .join('\n') ||
          previous?.text ||
          '',
      };
      if (u.name === 'invoke_subagent' || previous?.toolName === 'invoke_subagent') {
        row.toolName = 'invoke_subagent';
        row.activity = 'subagent';
        row.label = u.rawInput?.Role || u.args?.Role || previous?.label || 'Subagent';
        // agy confirms the launch here; the child's result arrives separately.
        row.subagentResult = '';
      }
      this.tools.set(u.toolCallId, row);
      this.emit(row);
    }
  }
}
export const cancelled = () => ({ outcome: { outcome: 'cancelled' } });

export async function promptContent(prompt, images) {
  const content = [{ type: 'text', text: prompt }];
  for (const file of images || [])
    content.push({
      type: 'image',
      mimeType:
        { '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' }[
          path.extname(file).toLowerCase()
        ] || 'image/jpeg',
      data: (await readFile(file)).toString('base64'),
    });
  return content;
}

export class AcpAdapter {
  constructor(executable, ask, agent) {
    this.executable = executable;
    this.agent = agent;
    this.ask = ask;
    this.connections = new Set();
    this.running = new Map();
    this.fresh = new Map();
    this.sessions = new Map();
  }
  async withClient(
    cwd,
    fn,
    receive = async (method) => (method === 'session/request_permission' ? cancelled() : undefined),
    live = false,
  ) {
    const c = new Connection(this.executable, cwd || homedir(), receive, this.agent, live);
    this.connections.add(c);
    try {
      await c.initialize();
      return await fn(c);
    } finally {
      c.close();
      this.connections.delete(c);
    }
  }
  async list(cursor = null) {
    const result = await this.withClient(homedir(), (c) => c.rpc('session/list', cursor ? { cursor } : {}));
    const sessions = result.sessions.map((s) => ({
      provider: this.agent.provider,
      localId: s.sessionId,
      title: runtimeSessionTitle(s.title) || this.agent.label,
      cwd: s.cwd,
      updated: Date.parse(s.updatedAt) || 0,
    }));
    for (const s of sessions) this.sessions.set(s.localId, s);
    return { sessions, cursor: result.nextCursor || null };
  }
  async metadata(id) {
    if (!this.sessions.has(id)) {
      let cursor = null;
      do {
        ({ cursor } = await this.list(cursor));
      } while (cursor && !this.sessions.has(id));
    }
    const s = this.sessions.get(id);
    if (!s) throw Error('没有找到本机 ' + this.agent.label + ' 会话');
    return { ...s, customTitle: s.title === this.agent.label ? undefined : s.title };
  }
  async create(cwd) {
    // Some CLIs persist only after the first prompt. Keep the creating process
    // until the turn attaches and release abandoned sessions after a timeout.
    const c = new Connection(
      this.executable, cwd,
      async (method) => method === 'session/request_permission' ? cancelled() : undefined,
      this.agent, true,
    );
    this.connections.add(c);
    try {
      await c.initialize();
      const session = await c.rpc('session/new', { cwd, mcpServers: [] });
      const id = session.sessionId;
      if (typeof id !== 'string' || !id) throw Error(this.agent.label + ' 未返回会话 ID');
      // A failed bind or an abandoned creation job may never start its turn.
      const timeout = setTimeout(() => {
        this.fresh.delete(id);
        this.connections.delete(c);
        c.close();
      }, 10 * 60_000);
      timeout.unref();
      this.fresh.set(id, { c, session, cwd, timeout });
      return id;
    } catch (error) {
      c.close();
      this.connections.delete(c);
      throw error;
    }
  }
  async hasSession(id, cwd) {
    // A session/new receipt can precede the first native checkpoint. Probe
    // with a separate process, since the in-memory session list can be stale.
    try {
      await this.withClient(cwd, client => client.rpc('session/load', { sessionId: id, cwd, mcpServers: [] }));
      return true;
    } catch (error) {
      if (missingNativeCheckpoint(error)) return false;
      throw error;
    }
  }
  async history(id,sourceCwd) {
    const cwd=sourceCwd||(await this.metadata(id)).cwd;
    const rows = new Map(),
      stream = new Transcript(id, (row) => rows.set(row.id, row), this.agent.label,id);
    await this.withClient(
      cwd,
      (c) => c.rpc('session/load', { sessionId: id, cwd, mcpServers: [] }),
      async (method, p) => {
        if (method === 'session/update') stream.sessionUpdate(p.sessionId,p.update);
        if (method === 'session/request_permission') return cancelled();
      },
    );
    stream.flush();
    return [...rows.values()];
  }
  async historyPage(id, cursor = null, snapshot={}) {
    const rows = snapshot.rows??=await this.history(id,snapshot.cwd),
      end = cursor ? rows.findIndex((r) => r.id === cursor) : rows.length;
    if (end < 0) throw Error('历史位置已变化，请重新打开会话');
    const start = Math.max(0, end - 20);
    return { items: rows.slice(start, end), cursor: start ? rows[start].id : null };
  }
  async fork() {
    throw Error(this.agent.label + ' ACP 不支持复制原生会话，可在同一目录新建会话');
  }
  canSteer() {
    return false;
  }
  promptTurn(client, params) {
    return client.rpc('session/prompt', params);
  }
  async permission(p, options, signal) {
    const details = {
      provider: this.agent.provider,
      commandId: options.commandId,
      projectId: options.projectId,
      approvalScope: options.approvalScope,
      ...(this.agent.provider === 'antigravity' ? {sessionId:options.sessionId, requesterId:options.requesterId} : {}),
      signal,
    };
    // An ACP agent can request an edit even after accepting plan mode.
    const planAllowsTool = options.mode !== 'plan' || ['read', 'search', 'think', 'fetch'].includes(p.toolCall?.kind);
    const allow = planAllowsTool && (
      options.access === 'full' ||
      await this.ask({
        ...details,
        kind: 'permission',
        title: this.agent.label + ' 请求操作权限',
        detail: p.toolCall?.title || this.agent.label,
      })
    );
    const choice = p.options?.find((o) => o.kind === (allow === true ? 'allow_once' : 'reject_once'));
    return !signal.aborted && choice
      ? { outcome: { outcome: 'selected', optionId: choice.optionId } }
      : cancelled();
  }
  async run(id, prompt, emit, options = {}) {
    if (this.running.has(id)) throw Error(this.agent.label + ' 会话正在运行');
    const controller = new AbortController(),
      run = { controller, commandId: options.commandId };
    this.running.set(id, run);
    const signal = controller.signal,
      relay = new DshStreamRelay(emit);
    const stream = new Transcript(randomUUID(), (row) => relay.push([row]), this.agent.label,id);
    let active = false;
    try {
      const fresh = this.fresh.get(id);
      const cwd=fresh?.cwd||options.cwd||(await this.metadata(id)).cwd;
      const receive = async (method, p) => {
        if (!active || signal.aborted || (p.sessionId && !stream.activeSession(p.sessionId)))
          return method === 'session/request_permission' ? cancelled() : undefined;
        if (method === 'session/update') {
          // Wanwu already records these inputs with their author's visibility.
          // A live echo of guidance would otherwise belong to the parent command.
          if (this.agent.omitLiveInputEcho && p.update.sessionUpdate === 'user_message_chunk') return;
          if(p.sessionId===id){
            run.client.guidance?.observe(p.update);
            this.onUpdate?.(id,p.update,cwd);
          }
          stream.sessionUpdate(p.sessionId,p.update);
          return;
        }
        if (method === 'session/request_permission') return this.permission(p, options, signal);
        return this.clientRequest?.(method, p, options, signal, emit);
      };
      const promptSession = async (c) => {
        run.client = c;
        if (signal.aborted) return { cancelled: true };
        const method = this.agent.resume && c.capabilities?.sessionCapabilities?.resume
          ? 'session/resume' : 'session/load';
        const session = fresh?.session || await c.rpc(method, { sessionId: id, cwd, mcpServers: [] });
        await this.configure(c, id, session, options, cwd);
        const content = await promptContent(prompt, options.images);
        if (signal.aborted) return { cancelled: true };
        active = true;
        c.guidance?.activate(id, options.onSteerReady);
        const result = await this.promptTurn(c, { sessionId: id, prompt: content }, run, options);
        stream.flush();
        if (stream.error && !signal.aborted) throw Error(stream.error);
        if (result.stopReason !== 'end_turn' && result.stopReason !== 'cancelled')
          throw Error(this.agent.label + ' 结束本轮：' + result.stopReason);
        return { cancelled: signal.aborted || result.stopReason === 'cancelled' };
      };
      if (!fresh) return await this.withClient(cwd, promptSession, receive, true);
      clearTimeout(fresh.timeout);
      this.fresh.delete(id);
      fresh.c.receive = receive;
      try {
        return await promptSession(fresh.c);
      } finally {
        fresh.c.close();
        this.connections.delete(fresh.c);
      }
    } catch (error) {
      if (signal.aborted) return { cancelled: true };
      throw error;
    } finally {
      active = false;
      controller.abort();
      stream.flush();
      relay.flush();
      this.running.delete(id);
    }
  }
  cancel(id) {
    const run = this.running.get(id);
    if (!run) return;
    run.controller.abort();
    run.client?.guidance?.close();
    run.client?.send({ method: 'session/cancel', params: { sessionId: id } });
    const c = run.client;
    if (c) setTimeout(() => c.close(), 1500).unref();
  }
  close() {
    for (const id of this.running.keys()) this.cancel(id);
    for (const { timeout } of this.fresh.values()) clearTimeout(timeout);
    for (const c of this.connections) c.close();
    this.fresh.clear();
    this.connections.clear();
  }
}

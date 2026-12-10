import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {agyQuota} from './runtime-quota.mjs';
const exec=promisify(execFile);
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { AcpAdapter, promptContent } from './acp-adapter.mjs';
import { antigravityProxyEnvironment } from './antigravity-proxy.mjs';
import { forkInTerminal, nativeSessionId, supportsAntigravityFork } from './antigravity-fork.mjs';
import { runtimeSessionTitle } from '../shared/runtime-session-title.mjs';
import { antigravityInterruption } from '../shared/command-error.mjs';

const loginError = '请先在这台电脑运行 agy acp --login / Sign in with agy acp --login on this computer';
const catalogTTL = 5 * 60_000;

function selection(configs, category) {
  const id = category === 'thought_level' ? 'thinking_level' : category;
  return configs?.find(o => o.type === 'select' && (o.category === category || o.id === id));
}

function choices(option) {
  // ACP can group a select's values (for example by model family).
  return (option?.options || []).flatMap(o => o.options || [o]);
}

async function selectValue(client, sessionId, configs, category, value) {
  const option = selection(configs, category);
  if (!choices(option).some(choice => choice.value === value))
    throw Error('Antigravity 不支持所选设置 / Unavailable Antigravity setting: ' + value);
  if (option.currentValue === value) return configs;
  const result = await client.rpc('session/set_config_option', { sessionId, configId: option.id, value });
  if (selection(result.configOptions, category)?.currentValue !== value)
    throw Error('Antigravity 未确认所选设置 / Antigravity did not apply: ' + value);
  return result.configOptions;
}

function effortFields(configs) {
  const effort = selection(configs, 'thought_level');
  return {efforts: choices(effort).map(o => o.value), defaultEffort: effort?.currentValue};
}

async function configureMode(client, sessionId, session, requestedMode) {
  const target = requestedMode === 'plan' ? 'plan' : 'default';
  const config = selection(session.configOptions, 'mode');
  if (config?.currentValue === target) return session.configOptions;
  if (choices(config).some(o => o.value === target))
    return selectValue(client, sessionId, session.configOptions, 'mode', target);

  const modes = session.modes;
  if (modes?.currentModeId === target) return session.configOptions;
  if (modes?.availableModes?.some(mode => mode.id === target)) {
    await client.rpc('session/set_mode', {sessionId, modeId: target});
  } else if (requestedMode === 'plan') {
    throw Error('此 Antigravity 会话不支持计划模式 / Plan mode is unavailable in this Antigravity session');
  }
  return session.configOptions;
}

export class AntigravityAdapter extends AcpAdapter {
  constructor(executable, ask) {
    super(executable, ask, {provider: 'antigravity', label: 'Antigravity', loginError, resume: true, reuseSessions: true, omitLiveInputEcho: true, proxyEnvironment: antigravityProxyEnvironment});
    this.catalogs = new Map();
    this.catalogLoads = new Map();
  }

  async quota() {
    const options={timeout:12000,maxBuffer:512*1024,windowsHide:true,env:{...process.env,...await antigravityProxyEnvironment()}};
    // Earlier versions interpret unknown subcommands as prompts.
    const {stdout,stderr}=await exec(this.executable,['--help'],options);
    if (!/^[ \t]+usage[ \t]{2,}\S/im.test(stdout+'\n'+stderr)) return [];
    const result=await exec(this.executable,['usage','--json'],options);
    return agyQuota(JSON.parse(result.stdout));
  }

  supportsFork() {
    if (!this.forkSupport || this.forkSupport.expires <= Date.now())
      this.forkSupport = {expires:Date.now() + 60000, result:supportsAntigravityFork(this.executable)};
    return this.forkSupport.result;
  }

  async fork(sourceId, cwd) {
    if (!nativeSessionId.test(sourceId) || !await this.supportsFork())
      throw Error('此设备未提供 Antigravity 原生会话复制 / Native session fork is unavailable');
    if (this.running.has(sourceId)) throw Error('原会话正在工作 / Source session is active');
    const {source, useTerminal, childId} = await this.withSessionHistory(sourceId, cwd, async (client, source) => {
      if (!source) throw Error('原会话没有可验证的历史 / Source session has no verifiable history');
      if (!client.capabilities?.sessionCapabilities?.fork) return {source, useTerminal:true};
      const result = await client.rpc('session/fork', {sessionId:sourceId, cwd, mcpServers:[]});
      return {source, childId:result?.sessionId};
    });
    // Only a missing capability takes the terminal path. An unconfirmed reply
    // may already have created a child, so never issue a second fork for it.
    const id = useTerminal ? await forkInTerminal(this.executable, sourceId, cwd) : childId;
    if (typeof id !== 'string' || id === sourceId || !nativeSessionId.test(id) ||
        await this.withSessionHistory(id, cwd, (_, signature) => signature) !== source)
      throw Error('无法验证 Antigravity 副本历史 / Could not verify forked conversation history');
    return id;
  }

  async withSessionHistory(id, cwd, afterReplay) {
    // Verify full replay from the independent ID. Chunk boundaries can change
    // when a native session is reopened, so hash contiguous text by role.
    const hash = createHash('sha256');
    let role = '', seen = false;
    return this.withClient(cwd, async client => {
      await client.rpc('session/load', {sessionId:id, cwd, mcpServers:[]});
      return afterReplay(client, seen ? hash.digest('hex') : null);
    }, (method, params) => {
      if (method === 'session/request_permission') return {outcome:{outcome:'cancelled'}};
      if (method !== 'session/update' || params.sessionId !== id) return;
      const update = params.update;
      if (!['user_message_chunk','agent_message_chunk'].includes(update?.sessionUpdate)) return;
      const block = update.content;
      if (!block) return;
      if (role !== update.sessionUpdate) { role = update.sessionUpdate; hash.update('\0' + role + '\0'); }
      hash.update(block.type === 'text' ? block.text : JSON.stringify(block));
      seen = true;
    });
  }

  async promptTurn(client, params, run, options) {
    // agy acp interprets another prompt on this active session as steering.
    // Write the parent first, then wake queue entries waiting through startup.
    options.traceCommand?.(options.commandId,'calling agy session/prompt');
    const parent = super.promptTurn(client, params);
    // agy attributes tool requests after live guidance to the original turn.
    if (options.access === 'workspace') run.approvalRequester = options.requesterId;
    run.guidance = new Set();
    run.parentPending = true;
    let result, parentError;
    try {
      options.onSteerReady?.();
      result = await parent;
      if (result?.stopReason !== 'end_turn') run.ending = true;
    } catch (error) {
      parentError = error;
      run.ending = true;
    } finally {
      run.parentPending = false;
    }
    // agy may settle the previous RPC as soon as another prompt arrives.
    // The newest RPC then owns the same turn through its remaining steps.
    while (run.guidance.size) await Promise.allSettled(run.guidance);
    if (parentError) throw parentError;
    if (run.guidanceFailure) throw run.guidanceFailure;
    return run.guidanceStop || result;
  }

  canSteer(id) {
    const run = this.running.get(id);
    return !!(run?.parentPending || run?.guidance?.size) && !run.ending &&
      !run.controller.signal.aborted && !run.client.closed;
  }

  async steer(id, prompt, {images, expectedParentId, onSteerSubmitted, requesterId} = {}) {
    const run = this.running.get(id);
    const isCurrent = () => this.running.get(id) === run && this.canSteer(id) &&
      (!expectedParentId || run.commandId === expectedParentId);
    const finished = () => Object.assign(Error('Antigravity turn has finished'), {code:'WANWU_STEER_BOUNDARY_CLOSED'});
    if (!isCurrent()) throw finished();
    if (run.approvalRequester && run.approvalRequester !== requesterId)
      throw Error('其他成员的引导将作为独立任务排队 / Guidance from another member requires a separate turn');
    const content = await promptContent(prompt, images);
    // Reading files can outlive the turn or coincide with starting its successor.
    if (!isCurrent()) throw finished();
    const response = run.client.rpc('session/prompt', {sessionId:id, prompt:content});
    run.guidance.add(response);
    let result;
    try {
      onSteerSubmitted?.();
      result = await response;
      if (!result?.stopReason) throw Error('Missing ACP stop reason');
    } catch (error) {
      // Only an explicit refusal before execution is safe to replay as a new
      // queued turn. Losing the connection after send leaves delivery unknown.
      if ([-32600, -32601, -32602].includes(error.acpCode)) throw error;
      run.ending = true;
      // The previous prompt may already have returned end_turn on handoff.
      // An internal RPC/model error on the tail still fails the whole run.
      const reason = antigravityInterruption(error.message) ? error.message :
        'Antigravity 未确认引导后的执行结果 / Antigravity did not confirm the guided turn result';
      run.guidanceFailure = Object.assign(Error(reason, {cause:error}), {
        code:'WANWU_STEER_UNCONFIRMED',
      });
      throw run.guidanceFailure;
    } finally {
      run.guidance.delete(response);
    }
    if (result.stopReason !== 'end_turn') {
      run.ending = true;
      run.guidanceStop = result;
      throw Object.assign(Error('Antigravity guidance was not confirmed'), {code:'WANWU_STEER_UNCONFIRMED'});
    }
  }

  async models(cwd = homedir()) {
    const cached = this.catalogs.get(cwd);
    if (cached?.expires > Date.now()) return cached.models;
    if (this.catalogLoads.has(cwd)) return this.catalogLoads.get(cwd);
    // Query as Wanwu. The terminal and some other ACP clients can see models
    // which the same signed-in account cannot select from this client.
    const load = this.withClient(cwd, async client => {
      const session = await client.rpc('session/new', {cwd, mcpServers: []});
      try {
        let configs = session.configOptions;
        const picker = selection(configs, 'model'), result = [];
        // Only this disposable session is reconfigured; never send it a prompt.
        for (const choice of choices(picker)) {
          configs = await selectValue(client, session.sessionId, configs, 'model', choice.value);
          result.push({
            id: choice.value, name: choice.name, default: choice.value === picker.currentValue,
            ...effortFields(configs),
          });
        }
        return result;
      } finally {
        if (client.capabilities?.sessionCapabilities?.close)
          await client.rpc('session/close', {sessionId: session.sessionId});
      }
    });
    this.catalogLoads.set(cwd, load);
    try {
      const models = await load;
      this.cacheCatalog(cwd, models);
      return models;
    } finally {
      this.catalogLoads.delete(cwd);
    }
  }

  cacheCatalog(cwd, models) {
    this.catalogs.delete(cwd);
    if (this.catalogs.size >= 16) this.catalogs.delete(this.catalogs.keys().next().value);
    this.catalogs.set(cwd, {models, expires: Date.now() + catalogTTL});
  }

  observeCatalog(cwd, configs) {
    const picker = selection(configs, 'model');
    if (!picker) return;
    const available = choices(picker), cached = this.catalogs.get(cwd);
    if (available.length === 1 && available[0].value === picker.currentValue) {
      this.cacheCatalog(cwd, [{
        id: picker.currentValue, name: available[0].name, default: true, ...effortFields(configs),
      }]);
    } else if (cached) {
      // Drop an outdated list if a newly opened session sees a different set.
      if (available.length !== cached.models.length || available.some((o,i) =>
        o.value !== cached.models[i].id || o.name !== cached.models[i].name)) this.catalogs.delete(cwd);
      else cached.models = cached.models.map(m => m.id === picker.currentValue ? {...m, ...effortFields(configs)} : m);
    }
  }

  async configure(client, sessionId, session, options, cwd) {
    let configs = await configureMode(client, sessionId, session, options.mode);
    this.observeCatalog(cwd, configs);
    if (options.model) configs = await selectValue(client, sessionId, configs, 'model', options.model);
    if (options.effort) await selectValue(client, sessionId, configs, 'thought_level', options.effort);
  }

  onUpdate(id, update, cwd) {
    if (update.sessionUpdate !== 'session_info_update') return;
    const previous = this.sessions.get(id), title = runtimeSessionTitle(update.title) || previous?.title;
    if (title) this.sessions.set(id, {
      provider: 'antigravity', localId: id, cwd, title,
      updated: Date.parse(update.updatedAt) || previous?.updated || 0,
    });
  }
}

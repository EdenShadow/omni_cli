import {claudeQuota,codexQuota} from './runtime-quota.mjs';
import {claudeUnconfirmedMessage} from '../shared/command-error.mjs';
import {CodexUsage,ClaudeUsage,codexCounters} from './token-usage.mjs';
import {findDesktopDsh} from './dsh-desktop.mjs';
import {findDesktopCodex} from './codex-desktop.mjs';
import {PROVIDERS} from '../shared/providers.mjs';
import {skillInstallRoot} from './skills/packages.mjs';
import {runtimeAnswerValues} from '../shared/runtime-questions.mjs';
import {askRuntimeQuestion,codexQuestionArgs,questionGuidance} from './runtime-question-flow.mjs';
import {withoutInlineMedia} from '../shared/transcript-media.mjs';
import {skillSearchRoots,localSkillCandidates} from './skills/local-reuse.mjs';
import {normalizeClaudeItems,claudeHistoryReader,ClaudeStream,claudeNoResponseText} from '../shared/claude-content.mjs';
import {nativeItemPage,missingNativeCheckpoint} from './runtime-history.mjs';
export {normalizeClaudeItems,normalizeClaudeMessage} from '../shared/claude-content.mjs';
import {spawnRuntime, runtimeSearchPath, resolveRuntimeExecutable, findCursorAgentAlias} from "./runtime-launch.mjs";
import { createInterface } from "node:readline";
import { EventEmitter } from "node:events";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  cpSync,
  statSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

const candidates = {
  antigravity: [
    process.env.WANWU_ANTIGRAVITY_PATH,
    process.platform === 'win32' && process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe'),
  ],
  cursor: [process.env.WANWU_CURSOR_PATH],
  codex: [
    process.env.WANWU_CODEX_PATH,
    path.join(homedir(), ".local/bin/codex"),
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    "/Applications/Codex.app/Contents/Resources/codex",
  ],
  claude: [
    process.env.WANWU_CLAUDE_PATH,
    path.join(homedir(), ".local/bin/claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ],
};
// Desktop and a separately installed CLI share ~/.dsh. The desktop owns the
// active session format after an update, even if an old dsh is first in PATH.
export function detectExternalDsh(directories=runtimePath().split(path.delimiter).filter(Boolean),{env=process.env,platform=process.platform,desktop=findDesktopDsh}={}){
  const resolve=file=>resolveRuntimeExecutable('dsh',file,{platform});
  const preferred=resolve(env.WANWU_DSH_PATH)||desktop({env,platform});
  if(preferred)return preferred;
  for(const dir of directories){
    for(const name of platform==='win32'?['dsh.exe','dsh.cmd','dsh']:['dsh']){
      const executable=resolve(path.join(dir,name));
      if(executable)return executable;
    }
  }
  return null;
}
export function runtimePath() {
  if(process.platform==='win32')return runtimeSearchPath();
  const nvm = path.join(homedir(), ".nvm/versions/node");
  const versions = existsSync(nvm)
    ? readdirSync(nvm)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        .map((v) => path.join(nvm, v, "bin"))
    : [];
  return [
    path.join(homedir(), ".local/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...versions,
    process.env.PATH || "",
  ].join(path.delimiter);
}
export function detectRuntimes() {
  const directories = runtimePath().split(path.delimiter).filter(Boolean);
  return PROVIDERS.map((provider) => {
    if (provider === 'dsh') {
      const executable=detectExternalDsh(directories);
      return {provider,available:!!executable,path:executable};
    }
    const name = {cursor: 'cursor-agent', antigravity: 'agy'}[provider] || provider;
    const executable = [
      ...candidates[provider],
      ...directories.flatMap((p) => (process.platform==='win32'?['.exe','.cmd','']:['']).map(ext=>path.join(p,name+ext))),
    ].map(p=>resolveRuntimeExecutable(provider,p)).find(Boolean);
    const resolved = executable || ({
      cursor: () => findCursorAgentAlias(directories),
      codex: findDesktopCodex,
    })[provider]?.();
    return { provider, available: !!resolved, path: resolved || null };
  });
}
export function hashTree(dir, template = dir) {
  const h = createHash("sha256");
  function walk(d, prefix = "") {
    for (const f of readdirSync(path.join(template, prefix), {
      withFileTypes: true,
    }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (f.name.startsWith(".")) continue;
      const relative = prefix + f.name;
      if (f.isDirectory()) walk(path.join(d, f.name), relative + "/");
      else if (f.isFile()) {
        h.update(relative);
        h.update(readFileSync(path.join(d, f.name)));
      }
    }
  }
  walk(dir);
  return h.digest("hex");
}
export function installSkills(sourceRoot, provider, onProgress = () => {}) {
  const root = skillInstallRoot(provider);
  mkdirSync(root, { recursive: true });
  const presets = ["office-character-studio", "office-space-designer", "announcement-designer", "wanwu-skills-sync", "wanwu-canvas"];
  return presets.filter(name => existsSync(path.join(sourceRoot, name))).map((name) => {
    const source = path.join(sourceRoot, name),
      dest = path.join(root, name),
      sourceHash = hashTree(source);
    onProgress({ name, state: "checking" });
    const receipt=path.join(dest,'.wanwu-skill.json');
    if(existsSync(receipt)) {
      let installed;try{installed=JSON.parse(readFileSync(receipt,'utf8'));}catch{return {name,state:'current',warning:'本地版本记录损坏，已保留现有技能'};}
      if(installed.source==='wanwu-registry') {
        onProgress({name,state:'current',version:installed.version});
        return {name,state:'current',hash:installed.sha256,version:installed.version};
      }
    }
    if (
      existsSync(dest) &&
      (() => {
        try {
          return hashTree(dest, source) === sourceHash;
        } catch {
          return false;
        }
      })()
    ) {
      onProgress({ name, state: "current" });
      return { name, state: "current", hash: sourceHash };
    }
    // Bootstrap is not an upgrade operation. Preserve external/manual skills;
    // registry updates use the content-checked installer and its explicit backup.
    if (localSkillCandidates(skillSearchRoots(provider,root),name).length||existsSync(dest)) {
      const result={name,state:'current',warning:'已保留已有本地技能；由项目技能同步核验版本 / Existing local skill preserved for project verification'};
      onProgress(result);return result;
    }
    cpSync(source, dest, { recursive: true });
    onProgress({ name, state: "installed" });
    return { name, state: "installed", hash: sourceHash };
  });
}
export function normalizeCodexItem(item, context = {}) {
  if (!item) return null;
  item = withoutInlineMedia(item);
  // Generated image bytes belong to the local file, never the transcript wire format.
  if (item.type === 'imageGeneration') {
    const {result, ...metadata} = item;
    return {id:item.id || randomUUID(),kind:'tool',role:'system',activity:item.type,
      label:'imageGeneration',status:item.status || context.status,turnId:context.turnId,
      startedAt:context.startedAtMs,completedAt:context.completedAtMs,
      text:[item.revisedPrompt,item.failure?.message].filter(v=>typeof v==='string').join('\n'),
      paths:typeof item.savedPath==='string'?[item.savedPath]:[],raw:metadata};
  }
  const common = { id: item.id || randomUUID(), raw: item.type === 'reasoning' ? {type:item.type,summary:item.summary} : item,
    turnId:context.turnId, startedAt:context.startedAtMs, completedAt:context.completedAtMs,
    status: item.status || context.status, activity:item.type };
  if (item.type === "agentMessage")
    return { ...common, kind: "message", role: "assistant", text: item.text, phase:item.phase };
  if(item.type==='collabAgentToolCall'){
    const agents=Object.entries(item.agentsStates||{});
    const result=agents.filter(([,state])=>state?.status==='completed').map(([,state])=>state.message).filter(Boolean).join('\n');
    return {...common,kind:'tool',role:'system',activity:'subagent',label:item.tool||'Subagent',
      text:agents.map(([id,state])=>id+' · '+state.status+(state.message?'\n'+state.message:'')).join('\n'),
      subagentResult:result};
  }
  if (item.type === "userMessage")
    return {
      ...common,
      kind: "message",
      role: "user",
      text: item.content
        .map((c) => c.text || (c.type.includes("mage") ? "[图片]" : ""))
        .join("\n"),
    };
  if (item.type === "reasoning")
    return {
      ...common,
      kind: "tool",
      role: "system",
      label: "思考摘要", activity:"reasoning",
      text: (item.summary || []).join("\n"),
    };
  return {
    ...common,
    kind: "tool",
    role: "system",
    label: item.type === 'mcpToolCall' ? [item.server,item.tool].filter(Boolean).join(' · ') : item.type, command:item.command, paths:item.changes?.map(c=>c.path), toolName:item.tool, query:item.query,
    text: item.command
      ? [item.command, item.aggregatedOutput].filter(Boolean).join("\n")
      : JSON.stringify(item, null, 2),
  };
}
export class CodexAdapter extends EventEmitter {
  constructor(executable, ask, {interruptTimeoutMs=5000}={}) {
    super();
    this.interruptTimeoutMs=interruptTimeoutMs;
    this.executable = executable;
    this.ask = ask;
    this.pending = new Map();
    this.tailReads = new Map();
    this.next = 1;
    this.turns = new Map();
    this.fresh = new Set();
  }
  async start() {
    if (this.ready) return this.ready;
    this.ready = this.initialize();
    try {
      return await this.ready;
    } catch (e) {
      this.ready = null;
      throw e;
    }
  }
  async initialize() {
    this.child = spawnRuntime(
      this.executable,
      ["app-server", "--listen", "stdio://", ...codexQuestionArgs],
      {
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          PATH: runtimePath(),
        },
      },
    );
    this.child.on("error", (e) => this.shutdown(e));
    this.child.on("exit", () => this.shutdown(Error("Codex 进程已退出")));
    this.child.stderr.on("data", () => {});
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      try {
        this.receive(JSON.parse(line));
      } catch {}
    });
    await this.rpc("initialize", {
      clientInfo: { name: "wanwu-ai", title: "万物 AI", version: "1.0.0" },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    this.child.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
  }
  shutdown(error) {
    this.tailReads.clear();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
    for (const t of this.turns.values()) {
      clearTimeout(t.completionProbe);
      t.controller?.abort();
      t.reject(t.terminalError||error);
    }
    this.turns.clear();
    this.ready = null;
  }
  rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = this.next++,
        timer = setTimeout(() => {
          this.pending.delete(id);
          reject(Error("Codex 请求超时：" + method));
        }, 60000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }
  async receive(msg) {
    if (msg.id !== undefined && !msg.method) {
      const p = this.pending.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        msg.error ? p.reject(Object.assign(Error(msg.error.message),{code:msg.error.code})) : p.resolve(msg.result);
      }
      return;
    }
    if (msg.id !== undefined && msg.method) {
      let result;
      try {
        const turn = this.turns.get(msg.params?.threadId);
        if(turn)turn.retries=0;
        const context = {provider: 'codex', requestId: String(msg.id),
          commandId:turn?.commandId, projectId:turn?.projectId, approvalScope: turn?.approvalScope, signal: turn?.controller?.signal};
        if (
          ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(msg.method)
        ) {
          const ok = await this.ask({
            ...context, kind: 'permission',
            title: "Codex 请求操作权限",
            detail: JSON.stringify(msg.params, null, 2),
          });
          result = { decision: ok === true ? "accept" : "decline" };
        } else if (msg.method === "item/tool/requestUserInput") {
          const answer = await askRuntimeQuestion(this.ask,{
            ...context, kind: 'question',
            title: "Codex 需要你的回答",
            detail: JSON.stringify(msg.params.questions),
            // Codex's optional "Other" row is not a closed-choice contract.
            // Wanwu always offers a text answer, including notes on a selection.
            questions: (msg.params.questions || []).map(q=>({...q,isOther:true})),
          },turn?.emit);
          result = {
            answers: Object.fromEntries(
              (msg.params.questions || []).map((q,i) => [
                q.id,
                { answers: runtimeAnswerValues(answer,q,i) },
              ]),
            ),
          };
        } else if (msg.method === "item/permissions/requestApproval") {
          const ok = await this.ask({...context, kind: 'permission',
            title: 'Codex 请求操作权限', detail: JSON.stringify(msg.params, null, 2)});
          result = { permissions: ok === true ? msg.params.permissions || {} : {}, scope: 'turn' };
        }
        else if (msg.method === "mcpServer/elicitation/request")
          result = { action: "decline", content: null };
        else {
          this.child.stdin.write(
            JSON.stringify({
              id: msg.id,
              error: {
                code: -32601,
                message: "Omni AI does not support this request",
              },
            }) + "\n",
          );
          return;
        }
        this.child.stdin.write(JSON.stringify({ id: msg.id, result }) + "\n");
      } catch {
        this.child.stdin.write(
          JSON.stringify({
            id: msg.id,
            error: { code: -32000, message: "Request declined" },
          }) + "\n",
        );
      }
      return;
    }
    const p = msg.params || {},
      turn = this.turns.get(p.threadId);
    if(p.threadId&&/^(turn|item)\//.test(msg.method||''))this.tailReads.delete(p.threadId);
    this.emit("notification", msg);
    if (!turn) {
      if(msg.method==='thread/tokenUsage/updated'){this.usageBaselines||=new Map();const total=codexCounters(p.tokenUsage?.total);if(total)this.usageBaselines.set(p.threadId,total);}
      return;
    }
    const eventTurnId=p.turnId||p.turn?.id;
    if(turn.turnId&&eventTurnId&&turn.turnId!==eventTurnId)return;
    if(!turn.turnId&&eventTurnId)turn.turnId=eventTurnId;
    // Once a terminal error is accepted, late retry/progress notifications must
    // not revive the turn while its interrupt acknowledgement is in flight.
    if(turn.terminalError&&msg.method!=='turn/completed')return;
    if(['item/agentMessage/delta','item/commandExecution/outputDelta','item/reasoning/summaryTextDelta','item/started','item/completed','turn/plan/updated'].includes(msg.method))turn.retries=0;
    if (msg.method === "item/agentMessage/delta")
      turn.emit({
        kind: "delta",
        id: p.itemId,
        role: "assistant",
        text: p.delta, turnId:p.turnId,
      });
    else if (msg.method === "item/commandExecution/outputDelta")
      turn.emit({ kind: "delta", id: p.itemId, turnId:p.turnId, role: "system", text: p.delta, activity:"command" });
    else if (msg.method === 'item/reasoning/summaryTextDelta') {
      turn.summaries ||= new Map();
      const parts = turn.summaries.get(p.itemId) || [];
      parts[p.summaryIndex] = (parts[p.summaryIndex] || '') + p.delta;
      turn.summaries.set(p.itemId, parts);
      turn.emit({kind:'tool', id:p.itemId, turnId:p.turnId, role:'system', activity:'reasoning', label:'思考摘要', status:'inProgress', text:parts.join('\n')});
    }
    else if (msg.method === 'turn/plan/updated')
      turn.emit({kind:'tool',id:p.turnId+':plan',turnId:p.turnId,role:'system',activity:'plan',label:'执行计划',text:(p.plan||[]).map(step=>(step.status==='completed'?'[x] ':'[ ] ')+step.step).join('\n')});
    else if (msg.method === "error") {
      const message=p.error?.message||p.message||'Codex connection failed';
      // Capacity errors explicitly ask the user to choose another model. Some
      // runtime versions still mark these retryable; do not retry that model.
      const capacity=/\b(?:selected\s+)?model\s+is\s+(?:currently\s+)?at\s+capacity\b/i.test(message);
      // Codex owns reconnection while it reports a retryable error.
      const willRetry=p.willRetry===true&&!capacity;
      turn.retries = (turn.retries || 0) + 1;
      if(!willRetry)turn.terminalError=Error(message);
      turn.emit({kind:'diagnostic',id:(p.turnId||turn.turnId||p.threadId)+':connection',turnId:p.turnId,role:'system',activity:'connection',willRetry,status:willRetry?'inProgress':'failed',attempts:turn.retries,text:message});
      if(!willRetry){
        if(capacity&&p.willRetry!==false)void this.interruptTurn(p.threadId,turn,turn.terminalError);
        else this.finishTurn(p.threadId,turn,turn.terminalError);
      }
    }
    else if (msg.method === "item/started" && p.item?.type !== "userMessage")
      turn.emit(normalizeCodexItem(p.item, {turnId:p.turnId,status:msg.method==='item/started'?'inProgress':'completed'}));
    else if (msg.method === "item/completed")
      turn.emit(normalizeCodexItem(p.item, {turnId:p.turnId,status:msg.method==='item/started'?'inProgress':'completed'}));
    else if (msg.method === "thread/tokenUsage/updated") {
      const accounting=turn.accounting?.accept(p);
      this.usageBaselines||=new Map();const total=codexCounters(p.tokenUsage?.total);if(total)this.usageBaselines.set(p.threadId,total);
      turn.emit({kind:"usage",...p,...(accounting?{accounting}:{})});
    }
    else if (msg.method === "turn/completed") {
      this.finishTurn(p.threadId,turn,p.turn?.status==='failed'?Error(p.turn?.error?.message||'Codex 执行失败'):null,{cancelled:p.turn?.status==='interrupted'});
    }
    if(['item/agentMessage/delta','item/commandExecution/outputDelta','item/reasoning/summaryTextDelta'].includes(msg.method)){turn.finalCandidate=false;turn.completionEpoch=(turn.completionEpoch||0)+1;clearTimeout(turn.completionProbe);}
    if(msg.method==='item/started'||msg.method==='item/completed'){
      turn.completionEpoch=(turn.completionEpoch||0)+1;
      if(msg.method==='item/completed'&&p.item?.type==='agentMessage'&&p.item.phase==='final_answer'){
        turn.finalCandidate=true;clearTimeout(turn.completionProbe);
        turn.completionProbe=setTimeout(()=>void this.reconcileFinalTurn(p.threadId,turn),8000);turn.completionProbe.unref?.();
      }else {turn.finalCandidate=false;clearTimeout(turn.completionProbe);}
    }
  }
  async reconcileFinalTurn(id,turn){
    if(this.turns.get(id)!==turn||!turn.finalCandidate||turn.completionChecking)return;
    turn.completionChecking=true;const epoch=turn.completionEpoch;
    try{
      // A final text alone is not completion. Confirm the Runtime is idle twice;
      // active tools, questions and a concurrently accepted steer stay running.
      for(let i=0;i<2;i++){
        const {thread}=await this.rpc('thread/read',{threadId:id,includeTurns:false});
        if(this.turns.get(id)!==turn||!turn.finalCandidate||turn.completionEpoch!==epoch||thread?.id!==id||thread.status?.type!=='idle')return;
        if(!i)await new Promise(resolve=>setTimeout(resolve,1000));
      }
      this.finishTurn(id,turn,null,{});
    }catch{/* Transport failures cannot prove completion. Retry without restarting the task. */}
    finally{
      turn.completionChecking=false;
      if(this.turns.get(id)===turn&&turn.finalCandidate){turn.completionProbe=setTimeout(()=>void this.reconcileFinalTurn(id,turn),15000);turn.completionProbe.unref?.();}
    }
  }
  finishTurn(id,turn,error,result) {
    if(this.turns.get(id)!==turn)return;
    clearTimeout(turn.completionProbe);turn.controller?.abort();this.turns.delete(id);
    error=turn.terminalError||error;
    if(error)turn.reject?.(error);else turn.resolve?.(result);
  }
  async interruptTurn(id,turn,error) {
    if(this.turns.get(id)!==turn||turn.interrupting)return;
    turn.interrupting=true;turn.controller?.abort();
    const turnId=turn.turnId||await turn.started;
    if(this.turns.get(id)!==turn)return;
    let timer;
    try {
      if(turnId)await Promise.race([
        this.rpc('turn/interrupt',{threadId:id,turnId}),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Codex interrupt timed out')),this.interruptTimeoutMs);}),
      ]);
      this.finishTurn(id,turn,error,{cancelled:true});
    } catch(e) {
      // An unresponsive runtime must stop before a new command can reuse it.
      if(this.turns.get(id)!==turn)return;
      this.child?.kill();this.shutdown(e);
    } finally {clearTimeout(timer);}
  }
  async list(cursor = null) {
    await this.start();
    const r = await this.rpc("thread/list", {
      limit: 80,
      cursor,
      sortKey: "updated_at",
      modelProviders: [],
    });
    return {
      sessions: r.data.map((t) => ({
        provider: "codex",
        localId: t.id,
        title: (t.name || t.preview || "Codex 会话").slice(0, 160),
        cwd: t.cwd,
        updated: t.updatedAt * 1000,
        busy: t.status?.type === "active",
      })),
      cursor: r.nextCursor,
    };
  }
  async metadata(id) {
    await this.start();
    return (
      await this.rpc("thread/read", { threadId: id, includeTurns: false })
    ).thread;
  }
  async hasSession(id) {
    try {
      await this.metadata(id);
      return true;
    } catch (error) {
      if (missingNativeCheckpoint(error)) return false;
      throw error;
    }
  }
  async historyPage(id, cursor = null, snapshot={}) {
    await this.start();
    const legacyPrefix='ww-codex-read:';
    if(!cursor?.startsWith(legacyPrefix)){
      try{
        // The source window and remote viewers use the same adapter. Share
        // only an outstanding native tail read, never a completed page or a
        // viewer-specific authorization, redaction or encryption decision.
        let pending=cursor==null?this.tailReads.get(id):undefined;
        if(!pending){
          pending=this.rpc('thread/items/list',{threadId:id,cursor,limit:20,sortDirection:'desc'});
          if(cursor==null)this.tailReads.set(id,pending);
        }
        let page;
        try{page=await pending;}
        finally{if(this.tailReads.get(id)===pending)this.tailReads.delete(id);}
        return {items:page.data.map(e=>normalizeCodexItem(e.item||e,e)).filter(Boolean)
          .reverse().map(({raw,...item})=>item),cursor:page.nextCursor||null};
      }catch(error){
        if(cursor||!(error.code===-32601||/unknown variant .thread\/items\/list.|method not found/i.test(error.message)))throw error;
      }
    }
    const turns=snapshot.turns??=(await this.rpc('thread/read',{threadId:id,includeTurns:true})).thread.turns;
    const entries=turns.flatMap(turn=>turn.items.map(item=>({item,turnId:turn.id})));
    const end=cursor?entries.findIndex(e=>legacyPrefix+e.item.id===cursor):entries.length;
    if(end<0)throw Error('历史位置已变化，请重新打开会话');
    const start=Math.max(0,end-20);
    return {items:entries.slice(start,end).map(e=>normalizeCodexItem(e.item,e)).filter(Boolean)
      .map(({raw,...item})=>item),cursor:start?legacyPrefix+entries[start].item.id:null};
  }
  async history(id) {
    await this.start();
    let cursor = null,
      result = [];
    do {
      const r = await this.rpc("thread/items/list", {
        threadId: id,
        cursor,
        limit: 100,
        sortDirection: "asc",
      });
      result.push(...r.data.map((e) => normalizeCodexItem(e.item || e, e)));
      cursor = r.nextCursor;
    } while (cursor);
    return result.filter(Boolean);
  }
  async quota() {
    await this.start();
    return codexQuota(await this.rpc('account/rateLimits/read',{}));
  }
  async models() {
    await this.start();const result=await this.rpc('model/list',{limit:100});
    const models=result.data.filter(m=>!m.hidden).map(m=>{
      const fastTier=Array.isArray(m.serviceTiers)?m.serviceTiers.find(t=>['priority','fast'].includes(t.id))?.id:m.additionalSpeedTiers?.includes('fast')?'fast':undefined;
      return {id:m.model||m.id,name:m.displayName||m.model,...(m.description?{description:m.description.slice(0,1000)}:{}),default:!!m.isDefault,efforts:(m.supportedReasoningEfforts||[]).map(e=>e.reasoningEffort),...(m.defaultReasoningEffort?{defaultEffort:m.defaultReasoningEffort}:{}),...(fastTier?{fastTier}:{})};
    });
    this.modelCatalog=models;return models;
  }
  async create(cwd, {access='workspace',mode='code'}={}) {
    await this.start();
    const id=(await this.rpc('thread/start',{cwd,approvalPolicy:access==='full'?'never':'on-request',sandbox:mode==='plan'?'read-only':access==='full'?'danger-full-access':'workspace-write'})).thread.id;
    this.fresh.add(id);return id;
  }
  async fork(id,cwd) {
    await this.start();
    if(this.turns.has(id))throw Error('请先结束当前任务 / Finish the active task first');
    return (await this.rpc('thread/fork',{threadId:id,cwd,excludeTurns:true})).thread.id;
  }
  async run(id, prompt, emit, {images=[],approvalScope,access='workspace',mode='code',model,effort,serviceTier,commandId,projectId,onSteerReady}={}) {
    await this.start();
    if(serviceTier&&serviceTier!=='default'){
      const selected=(this.modelCatalog||await this.models()).find(m=>m.id===model);
      if(!selected?.fastTier||!['fast','priority'].includes(serviceTier))throw Error('此模型当前不支持极速，请关闭后重试 / Fast mode is unavailable for this model; turn it off and retry');
      serviceTier=selected.fastTier;
    }
    const approvalPolicy=access==='full'?'never':'on-request';
    const fresh=this.fresh.delete(id);
    if(!fresh){this.usageBaselines?.delete(id);await this.rpc('thread/resume',{threadId:id,approvalPolicy,sandbox:mode==='plan'?'read-only':access==='full'?'danger-full-access':'workspace-write',excludeTurns:true});}
    return new Promise((resolve,reject)=>{
      const controller=new AbortController();const turn={resolve,reject,emit,approvalScope,commandId,projectId,controller,accounting:new CodexUsage({baseline:this.usageBaselines?.get(id),fresh,model})};this.turns.set(id,turn);
      turn.started=this.rpc('turn/start',{
        additionalContext:{'wanwu-question-ui':{kind:'application',value:questionGuidance}},
        threadId:id,input:[{type:'text',text:mode==='plan'?'Plan and explain only. Do not modify files or execute changes.\n\n'+prompt:prompt,text_elements:[]},...images.map(p=>({type:'localImage',path:p}))],
        ...(commandId?{clientUserMessageId:commandId}:{}),...(model?{model}:{}),...(effort?{effort}:{}),...(serviceTier?{serviceTier:serviceTier==='default'?null:serviceTier}:{}),approvalPolicy,
        sandboxPolicy:mode==='plan'?{type:'readOnly'}:access==='full'?{type:'dangerFullAccess'}:{type:'workspaceWrite',writableRoots:[],networkAccess:true,excludeTmpdirEnvVar:false,excludeSlashTmp:false},
      }).then(r=>{turn.turnId=r.turn.id;onSteerReady?.();return r.turn.id;}).catch(e=>{this.finishTurn(id,turn,e);return null;});
    });
  }
  canSteer(id) { return !!this.turns.get(id)?.turnId; }
  async steer(id,prompt,{images=[],commandId}={}) {
    const turn=this.turns.get(id);if(!turn)throw Error('会话已结束');
    turn.finalCandidate=false;turn.completionEpoch=(turn.completionEpoch||0)+1;clearTimeout(turn.completionProbe);
    const turnId=turn.turnId||await turn.started;if(!turnId||this.turns.get(id)!==turn)throw Error('会话已结束');
    await this.rpc('turn/steer',{threadId:id,expectedTurnId:turnId,...(commandId?{clientUserMessageId:commandId}:{}),input:[{type:'text',text:prompt,text_elements:[]},...images.map(p=>({type:'localImage',path:p}))]});
  }
  async cancel(id) {
    const turn=this.turns.get(id);if(turn)await this.interruptTurn(id,turn);
  }
  close() {
    this.child?.kill();this.shutdown(Error('Codex runtime closed'));
  }
}
export class ClaudeAdapter {
  constructor(executable, ask) {
    this.executable = executable;
    this.ask = ask;
    this.running = new Map();
    this.dirs = new Map();
  }
  async sdk() {
    return import("@anthropic-ai/claude-agent-sdk");
  }
  async list(offset = 0) {
    const { listSessions } = await this.sdk();
    const rows = await listSessions({ limit: 80, offset: Number(offset) || 0 });
    rows.forEach((s) => this.dirs.set(s.sessionId, s.cwd));
    return {
      sessions: rows.map((s) => ({
        provider: "claude",
        localId: s.sessionId,
        title: (
          s.customTitle ||
          s.summary ||
          s.firstPrompt ||
          "Claude 会话"
        ).slice(0, 160),
        cwd: s.cwd,
        updated: s.lastModified,
      })),
      cursor: rows.length === 80 ? String((Number(offset) || 0) + 80) : null,
    };
  }
  async hasSession(id,cwd){
    const {getSessionInfo}=await this.sdk();
    return !!await getSessionInfo(id,{dir:cwd});
  }
  async metadata(id) {
    const { getSessionInfo } = await this.sdk();
    const s = await getSessionInfo(id);
    if (!s) throw Error("本地 Claude 会话不存在");
    this.dirs.set(id, s.cwd);
    return s;
  }
  async historyPage(id, cursor = null, snapshot={}) {
    const {getSessionMessages} = await this.sdk();
    const rows=snapshot.rows??=await getSessionMessages(id,{dir:this.dirs.get(id),includeSystemMessages:true});
    // Stable UUID boundary avoids offset drift when the original session grows.
    return nativeItemPage(rows,cursor,row=>row.uuid||row.message?.id,snapshot.normalize??=claudeHistoryReader(rows));
  }
  async history(id) {
    const { getSessionMessages } = await this.sdk();
    return (await getSessionMessages(id, { includeSystemMessages: true })).flatMap(normalizeClaudeItems);
  }
  async create(cwd) {
    const id = randomUUID();
    this.dirs.set(id, cwd);
    return id;
  }
  async fork(id,cwd,title) {
    if(this.running.has(id))throw Error('请先结束当前任务 / Finish the active task first');
    const {forkSession}=await this.sdk();
    const result=await forkSession(id,{dir:cwd,title});
    this.dirs.set(result.sessionId,cwd);return result.sessionId;
  }
  async quota(_model,cwd) {
    return this.withCatalogQuery(cwd,async q=>{
      const usage=q.usage ?? q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
      return typeof usage==='function'?claudeQuota(await usage.call(q,{skipBehaviors:true})):[];
    },{tools:[],mcpServers:{},strictMcpConfig:true,settings:{disableAllHooks:true}});
  }
  async models(cwd) {
    return this.withCatalogQuery(cwd,async q=>(await q.supportedModels()).map(m=>({id:m.value,name:m.displayName,...(m.description?{description:m.description.slice(0,1000)}:{}),efforts:m.supportedEffortLevels||[]})));
  }
  async withCatalogQuery(cwd,read,options={}) {
    const {query}=await this.sdk();const controller=new AbortController();
    const input=(async function*(){await new Promise(resolve=>controller.signal.addEventListener('abort',resolve,{once:true}));})();
    const q=query({prompt:input,options:{cwd:cwd||homedir(),pathToClaudeCodeExecutable:this.executable,env:{...process.env,PATH:runtimePath()},abortController:controller,settingSources:['user','project','local'],persistSession:false,...options}});
    const timer=setTimeout(()=>controller.abort(),15000);
    try{return await read(q);}
    finally{clearTimeout(timer);controller.abort();q.close();}
  }
  userMessage(id,prompt,images=[],uuid=randomUUID()){
    return {type:'user',uuid,message:{role:'user',content:[{type:'text',text:prompt},...images.map(p=>({type:'image',source:{type:'base64',media_type:({'.png':'image/png','.webp':'image/webp','.gif':'image/gif'})[path.extname(p).toLowerCase()]||'image/jpeg',data:readFileSync(p).toString('base64')}}))]},parent_tool_use_id:null,session_id:id};
  }
  async run(id,prompt,emit,{fresh=false,images=[],approvalScope,access='workspace',mode='code',model,effort,commandId,projectId,onSteerReady}={}){
    const {query}=await this.sdk(),controller=new AbortController(),cwd=this.dirs.get(id)||homedir();
    const initial=this.userMessage(id,prompt,images,commandId);const pending=[initial];let wake,closed=false;
    const inbox={
      get closed(){return closed;},
      push(value){pending.push(value);wake?.();},
      close(){closed=true;wake?.();},
      async *[Symbol.asyncIterator](){
        while(pending.length || !closed){
          if(pending.length)yield pending.shift();
          else await new Promise(resolve=>{wake=resolve;});
        }
      }
    };
    const permissionMode=mode==='plan'?'plan':access==='full'?'bypassPermissions':'default';
    const q=query({prompt:inbox,options:{cwd,pathToClaudeCodeExecutable:this.executable,env:{...process.env,PATH:runtimePath(),CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS:'1'},...(fresh?{sessionId:id}:{resume:id}),includePartialMessages:true,settingSources:['user','project','local'],systemPrompt:{type:'preset',preset:'claude_code',append:questionGuidance},permissionMode,allowDangerouslySkipPermissions:access==='full',...(model?{model}:{}),...(effort?{effort}:{}),abortController:controller,
      canUseTool:async(toolName,input,options)=>{
        const context={provider:'claude',requestId:randomUUID(),approvalScope,commandId,projectId,signal:options?.signal?AbortSignal.any([controller.signal,options.signal]):controller.signal};
        if(toolName==='AskUserQuestion'){
          const answer=await askRuntimeQuestion(this.ask,{...context,kind:'question',title:'Claude 需要你的回答',detail:JSON.stringify(input.questions,null,2),questions:input.questions||[]},emit);
          return answer!==false?{behavior:'allow',updatedInput:{...input,answers:Object.fromEntries((input.questions||[]).map((q,i)=>[q.question,runtimeAnswerValues(answer,q,i).join(', ')]))}}:{behavior:'deny',message:'The user cancelled the question.'};
        }
        const allow=await this.ask({...context,kind:toolName==='ExitPlanMode'?'confirmation':'permission',title:'Claude 请求操作权限',detail:toolName+'\n'+JSON.stringify(input,null,2)});
        return allow===true?{behavior:'allow',updatedInput:input}:{behavior:'deny',message:'The user declined this action.'};
      }}});
    const running={q,controller,inbox,pendingInputs:new Set([initial.uuid])};
    this.running.set(id,running);onSteerReady?.();
    const stream=new ClaudeStream(),accounting=new ClaudeUsage(model);
    let hasReply=false,hasTool=false,sessionState,drainWhenIdle=false;
    try{
      for await(const m of q){
        const consumed=m.user_message_uuids?.length?m.user_message_uuids:m.user_message_uuid?[m.user_message_uuid]:[];
        if(consumed.length && !consumed.some(uuid=>running.pendingInputs.has(uuid)))continue;
        if(m.type!=='result'){
          if(m.type==='system' && m.subtype==='session_state_changed'){
            sessionState=m.state;
            if(sessionState==='idle' && drainWhenIdle && running.pendingInputs.size===1)inbox.close();
          }
          if(!['stream_event','assistant','user','system'].includes(m.type))continue;
          for(const item of stream.accept(m)){
            if(!m.parent_tool_use_id && (m.type==='assistant'||m.type==='stream_event')){
              if(item.role==='assistant' && item.text?.trim())hasReply=true;
              if(item.kind==='tool' && item.id?.startsWith('claude-tool:'))hasTool=true;
            }
            emit(item);
          }
          continue;
        }

        emit({kind:'usage',usage:m.usage,cost:m.total_cost_usd,accounting:accounting.accept(m)});
        if(controller.signal.aborted)return {cancelled:true};
        const hadReply=hasReply,hadTool=hasTool;
        hasReply=false;hasTool=false;
        const failed=m.is_error || m.subtype?.startsWith('error_');

        const text=typeof m.result==='string'?m.result.trim():'';
        const usage=m.usage;
        const zeroUsage=usage?.input_tokens===0 && usage?.output_tokens===0 &&
          !usage.cache_read_input_tokens && !usage.cache_creation_input_tokens;
        const noModelWork=zeroUsage || (m.num_turns===0 && !usage);
        const placeholder=text===claudeNoResponseText && noModelWork;
        const emptyTurn=!hadReply && !hadTool && !m.local_command && (!text || placeholder) && noModelWork;
        if(!failed && emptyTurn && !consumed.length){
          // Resuming can emit a previous background task's synthetic result first.
          // Keep reading the same query. On legacy producers, finish the input
          // iterator so the SDK can drain the submitted prompt and eventually exit.
          drainWhenIdle=!(m.queued_turn_count>0);
          const legacyResult=sessionState===undefined && m.queued_turn_count===undefined;
          if(drainWhenIdle && running.pendingInputs.size===1 && (legacyResult || sessionState==='idle'))inbox.close();
          continue;
        }
        if(!failed && !consumed.length && m.queued_turn_count>0 && running.pendingInputs.size===1)continue;
        drainWhenIdle=false;
        if(!failed && text && !hadReply && !placeholder){
          emit({id:m.uuid||randomUUID(),kind:'message',role:'assistant',status:'completed',text:m.result});
        }
        if(consumed.length){
          for(const uuid of consumed)running.pendingInputs.delete(uuid);
        }else{
          running.pendingInputs.delete(running.pendingInputs.values().next().value);
        }
        if(running.pendingInputs.size && !m.startup_failure_reason)continue;
        if(failed)throw Error(m.errors?.join('\n')||m.result||'Claude 执行失败');
        if(emptyTurn)throw Error(claudeUnconfirmedMessage);
        return {cancelled:false};
      }
      if(controller.signal.aborted)return {cancelled:true};
      throw Error(claudeUnconfirmedMessage);
    }catch(e){if(controller.signal.aborted)return {cancelled:true};throw e;}
    finally{pending.length=0;inbox.close();controller.abort();q.close?.();this.running.delete(id);}
  }
  canSteer(id) { const r=this.running.get(id);return !!r && !r.inbox.closed; }
  async steer(id,prompt,{images=[],commandId}={}){
    const r=this.running.get(id);if(!r || r.inbox.closed)throw Error('会话已结束');
    const message=this.userMessage(id,prompt,images,commandId);r.pendingInputs.add(message.uuid);
    try{await r.q.interrupt();if(this.running.get(id)!==r || r.inbox.closed)throw Error('会话已结束');r.inbox.push({...message,priority:'now'});}
    catch(e){r.pendingInputs.delete(message.uuid);throw e;}
  }
  async cancel(id) {
    const r = this.running.get(id);
    if (r) {
      try {
        await r.q.interrupt();
      } catch {}
      r.controller.abort();
    }
  }
  close() {
    for (const r of this.running.values()) r.controller.abort();
  }
}
export function safeWorkspace(root, file) {
  const target = path.resolve(root, file);
  if (!target.startsWith(path.resolve(root) + path.sep))
    throw Error("文件超出生成目录");
  if (!realpathSync(target).startsWith(realpathSync(root) + path.sep))
    throw Error("不允许外部符号链接");
  if (statSync(target).size > 16 * 1024 * 1024) throw Error("生成文件过大");
  return target;
}

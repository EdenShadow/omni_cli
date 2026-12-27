import {retrySecurityReports} from './command-security.mjs';
import {runtimeHistoryPage,continuationText,visibleRuntimeItem} from './runtime-history.mjs';
import {propBehaviorContract,assertRequestedPropBehavior} from '../shared/prop-behavior.mjs';
import {applyOfficeStyle,officeStylePatch,clearOfficeStyle,officeStyleContract,officeReplacementContract,officeReplacementPatch,isLockedOfficeEdit} from '../shared/office-style.mjs';
import {relayTextQuestions} from './text-question-relay.mjs';
import {PROVIDERS,supportsBackgroundTasks} from '../shared/providers.mjs';
import {sessionNameFields} from '../shared/session-mentions.mjs';
import {CursorAdapter} from './cursor-adapter.mjs';
import {AntigravityAdapter} from '../../src/antigravity-adapter.mjs';
import {DshAdapter, ExternalDshAdapter} from './dsh-adapter.mjs';
import {ConversationPrivacy,redactSecretValues} from '../shared/conversation-privacy.mjs';
import {ENCRYPTED_COMMAND_ERROR} from '../shared/command-error.mjs';
import {NativeChatEncryption} from './chat-encryption.mjs';
import {requestsImageChatDelivery,generatedImageEvent} from '../shared/image-chat-delivery.mjs';
import {groupChatState} from './group-chat.mjs';
import {DeviceServices} from './device-services.mjs';
import {DeviceScheduler} from './device-scheduler.mjs';
import {LocalOutputs,outputReferences} from './local-outputs.mjs';
import {SkillUpdateBarrier} from './skills/update-barrier.mjs';
import {SkillExchange} from './skills/exchange.mjs';
import {DeviceWorkbench,prepareCommand,authorizeDispatchedCommand} from './workbench.mjs';
import {compactDshOutbox} from './dsh-stream-relay.mjs';
import {compactRuntimeOutbox} from './runtime-stream-outbox.mjs';
import {RuntimeApprovals,applyRuntimeAccess} from './approvals.mjs';
import {ApprovalRelay} from './approval-relay.mjs';
import { WebSocket } from "./system-network.mjs";
import { randomUUID } from "node:crypto";
import { hostname, platform } from "node:os";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import path from "node:path";
import {
  detectExternalDsh,
  detectRuntimes,
  installSkills,
  CodexAdapter,
  ClaudeAdapter,
  safeWorkspace,
} from "./runtimes.mjs";
import {AnnouncementDrafts} from './announcements.mjs';
import {NasHttpHost} from './nas-http.mjs';
import {DesktopSkills} from './skills/service.mjs';
export class RuntimeBridge {
  constructor({
    request,
    store,
    save,
    notify,
    skillsRoot,
    dataDir,
    publicDir,
    documentsPath,
    runtimeDirectory,
    writeRemoteClipboard,
    createRemotePeer,
    memberAntigravity = false,
  }) {
    Object.assign(this, {
      memberAntigravity,
      request,
      store,
      save,
      notify,
      skillsRoot,
      dataDir,
      publicDir,
      documentsPath,
    runtimeDirectory,
      writeRemoteClipboard,
    });
    this.nasHost=new NasHttpHost(this);
    this.adapters = {};
    this.chatEncryption=new NativeChatEncryption(this);
    this.workbench=new DeviceWorkbench(this);
    this.scheduler=new DeviceScheduler(this);
    this.deviceServices=new DeviceServices(this);
    this.busy = new Map();
    this.steeringParents = new Map();
    this.pendingClaims = new Map();
    this.resetApprovals();
    // Legacy imports may have left a large transcript upload queue. Never resume it.
    this.outbox = (store.outbox || []).filter(e => !e.id?.startsWith('history-'));
    this.catalog = new Map();
    this.mappings = store.mappings || {};
    this.localOutputs = new LocalOutputs(this);
    this.stopped = false;
    this.generationJobs = new Map();
    this.skills = new DesktopSkills(this,{detect:()=>detectRuntimes().filter(r=>this.store.device?.runtimes?.includes(r.provider))});
    this.announcements = new AnnouncementDrafts(this);
    this.skillUpdates=new SkillUpdateBarrier(this);
    this.skillExchange=new SkillExchange(this);
  }
  adapter(provider) {
    if (!PROVIDERS.includes(provider))
      throw Error("不支持这个 Runtime");
    if (!this.adapters[provider]) {
      const runtime = detectRuntimes().find((r) => r.provider === provider);
      if (!runtime.available)
        throw Error(`没有找到 ${provider}，请先安装并登录`);
      const ask = (details) => this.approvals.request({...details,sessionId:Object.entries(this.mappings).find(([,m])=>m===this.busy.get(details.commandId))?.[0]});
      this.adapters[provider] = provider==='antigravity' ? new AntigravityAdapter(runtime.path,ask)
        : provider==='cursor' ? new CursorAdapter(runtime.path,ask)
        // Re-resolve on each new reader/writer. A desktop update can move
        // the installation while a previous turn is still running.
        : provider==='dsh' ? new ExternalDshAdapter(()=>detectExternalDsh(),ask,{provider})
        : provider === "codex"
          ? new CodexAdapter(runtime.path, ask)
          : new ClaudeAdapter(runtime.path, ask);
      applyRuntimeAccess(this.adapters[provider], () => this.approvals, provider);
    }
    return this.adapters[provider];
  }
  persist() {
    this.store.outbox = this.outbox;
    this.store.mappings = this.mappings;
    delete this.store.seen;
    this.save();
  }
  resetApprovals() {
    const approvals = new RuntimeApprovals({store:this.store,save:this.save,notify:e=>{this.notify(e);relay.event(e);}});
    const relay = new ApprovalRelay(this,approvals);
    approvals.onAutomaticAnswer=id=>void relay.answer({id,answer:true}).catch(()=>{});
    this.approvals=approvals;this.approvalRelay=relay;
  }
  approve(data) {
    return this.approvalRelay.answer(data);
  }
  async bind(providers, recoverDeviceId) {
    if(this.busy.size||this.generationJobs.size||this.skills.jobs.size)throw Error("请先结束当前设备任务，再更新绑定");
    if (
      !Array.isArray(providers) ||
      !providers.length ||
      providers.some((p) => !PROVIDERS.includes(p))
    )
      throw Error("请选择 Runtime");
    for (const p of providers) {
      this.adapter(p);
      installSkills(this.skillsRoot, p, (detail) =>
        this.notify({ type: "skill-progress", provider: p, ...detail }),
      );
    }
    this.store.installation ||= randomUUID();
    if(recoverDeviceId&&recoverDeviceId!==this.store.device?.id&&this.outbox.length)throw Error("还有未同步的任务消息，请同步完成后再恢复其他设备绑定");
    if(this.pumping||this.flushing||this.workbench.running||this.scheduler.running)throw Error("设备正在同步，请稍后重试绑定");
    this.stop();this.ws=null;this.adapters={};
    this.resetApprovals();
    let result;
    try{result = await this.request("/api/devices/bind", "POST", {
      installation: this.store.installation,
      machineKey:this.store.machineKey,
      installations:this.store.installationCandidates,
      ...this.recoveryEvidence,
      ...(recoverDeviceId?{recoverDeviceId}:{}),
      name: this.store.deviceName || hostname(),
      platform: platform(),
      runtimes: providers,
    });}catch(error){await this.start().catch(()=>{});throw error;}
    // Reconnect with the new credential, even when refreshing the same device.
    this.store.installation=result.installation||this.store.installation;
    this.store.device = result.device;
    this.store.deviceToken = result.deviceToken;
    this.save();
    this.resetApprovals();
    await this.start();
    return result.device;
  }
  async list({ provider, cursor }) {
    const page = await this.adapter(provider).list(cursor);
    for (const session of page.sessions) this.catalog.set(`${provider}:${session.localId}`, session);
    return page;
  }
  async restoreDevice(deviceId) {
    if(this.busy.size||this.generationJobs.size||this.skills.jobs.size||this.outbox.length)throw Error('请先完成当前设备任务和消息同步 / Finish current tasks and sync first');
    this.stop();this.ws=null;this.adapters={};
    this.resetApprovals();
    try{
      const result=await this.request('/api/devices/recover','POST',{deviceId,machineKey:this.store.machineKey});
      this.store.installation=result.installation;this.store.device=result.device;this.store.deviceToken=result.deviceToken;
      this.save();this.resetApprovals();this.notify({type:'device-binding',device:result.device});await this.start();return result.device;
    }catch(error){await this.start().catch(()=>{});throw error;}
  }
  async importSession(data) {
    return (await this.importSessions({projectId: data.projectId, sessions: [data]}))[0];
  }
  async importSessions({projectId, sessions}) {
    if (!this.store.device) throw Error("请先绑定当前设备");
    if (!Array.isArray(sessions) || !sessions.length || sessions.length > 500)
      throw Error("请选择 1–500 条会话");
    // The picker already read this metadata. Import must not start or read a Runtime.
    const selected = sessions.map(s => {
      const local = this.catalog.get(`${s.provider}:${s.localId}`);
      if (!local) throw Error("请刷新本机会话列表后重试");
      return local;
    });
    const imported = await this.request("/api/sessions/import", "POST", {
      projectId, deviceId: this.store.device.id,
      sessions: selected.map(({provider, localId, title}) => ({provider, localId, title})),
    });
    for (const s of imported) {
      const local = this.catalog.get(`${s.provider}:${s.localId}`);
      if(!local||this.mappings[s.id]?.localId===s.localId)continue; // A previously imported segment may now belong to a switched conversation.
      this.mappings[s.id] = {...this.mappings[s.id], provider: s.provider,
        localId: s.localId, cwd: local.cwd, imported: true};
    }
    this.persist();
    this.workbench.metadataSent=false;
    return imported;
  }
  async resolveMapping(sessionId,provider,localId){
    const existing=this.mappings[sessionId];
    if(existing&&existing.provider===provider&&existing.localId===localId)return existing;
    const previousLocalId=existing?.localId;
    // Rebuild a lost local link only from an actual local Runtime session.
    const sessions=await this.request('/api/bridge/sessions?sessionId='+encodeURIComponent(sessionId),'GET',undefined,true);
    const source=sessions.find(s=>s.id===sessionId&&s.provider===provider&&s.localId===localId);
    if(!source)throw Error('会话已变化 / Session changed');
    // A refresh can arrive before the remap receipt, including after a restart.
    if(existing?.provider===provider&&existing.pendingNativeId===localId&&this.mappings[sessionId]===existing){
      existing.localId=localId;delete existing.pendingNativeId;this.persist();return existing;
    }
    let cwd,fresh=false;
    if(/^(pending|switch)-/.test(localId)){
      cwd=source.cwd;fresh=true;
    }else{
      cwd=(await this.adapter(provider).metadata(localId))?.cwd;
    }
    if(!cwd||!path.isAbsolute(cwd)||!existsSync(cwd))throw Error('请在原电脑重新导入此会话，未找到本地工作目录');
    const latest=this.mappings[sessionId];
    if(latest!==existing||latest?.localId!==previousLocalId){
      if(latest?.provider===provider&&latest.localId===localId)return latest;
      throw Error('会话已变化 / Session changed');
    }
    const mapping={provider,localId,cwd,imported:true,
      ...(source?.priorRuntimes?{priorRuntimes:source.priorRuntimes}:{}),
      ...(source?.historyRuntimes?{historyRuntimes:source.historyRuntimes}:{}),
      ...(source?.encryptedChat||existing?.encryptedChat?{encryptedChat:true,groupChat:{...existing?.groupChat,projectId:source?.projectId||existing?.groupChat?.projectId}}:{}),
      ...(localId.startsWith('switch-')?{autoTitle:false,needsContinuation:!!source.priorRuntimes?.length}:{}),
      ...(fresh?{fresh:true}:{})};
    this.mappings[sessionId]=mapping;this.persist();this.workbench.metadataSent=false;return mapping;
  }
  privacyFor(sessionId) {
    this.conversationPrivacy ||= new Map();
    if(!this.conversationPrivacy.has(sessionId))this.conversationPrivacy.set(sessionId,new ConversationPrivacy());
    return this.conversationPrivacy.get(sessionId);
  }
  async followHarnessHistory(sessionId){
    this.historyFollow?.abort();
    if(!sessionId||this.stopped||!this.store.device?.id||!this.store.token||
        (this.mappings[sessionId]&&this.mappings[sessionId].provider!=='dsh'))return false;
    const follow=this.historyFollow=new AbortController();
    const {signal}=follow,token=this.store.token,deviceId=this.store.device.id;
    const source=await this.request('/api/sessions/'+encodeURIComponent(sessionId)+'/history?source=1','GET',undefined,false,false,
      AbortSignal.any([signal,AbortSignal.timeout(15000)]));
    if(!this.mappings[sessionId]&&!signal.aborted&&this.store.token===token&&source.sessionId===sessionId&&source.deviceId===deviceId&&source.provider==='dsh')
      await this.resolveMapping(sessionId,'dsh',source.localId);
    const current=()=>!signal.aborted&&this.store.token===token&&this.store.device?.id===deviceId&&
      this.mappings[sessionId]?.provider==='dsh'&&this.mappings[sessionId].localId===source.localId;
    if(!current()||source.sessionId!==sessionId||source.deviceId!==deviceId||source.provider!=='dsh')return false;
    return this.adapter('dsh').followHistory(source.localId,signal,invalidated=>{
      if(!current())return follow.abort();
      this.notify({type:'dsh-history-changed',sessionId,invalidated});
      if(invalidated)follow.abort();
    },true);
  }
  async selectHarnessModel({sessionId,localId,model,effort,time}){
    const token=this.store.token,deviceId=this.store.device?.id;
    const choices=this.harnessChoices??=new Map(),choice={};
    const current=()=>choices.get(sessionId)===choice&&!this.stopped&&token&&this.store.token===token&&deviceId&&this.store.device?.id===deviceId&&
      this.mappings[sessionId]?.provider==='dsh'&&this.mappings[sessionId].localId===localId;
    if(typeof model!=='string'||model.length>180||typeof effort!=='string'||effort.length>40||!Number.isSafeInteger(time))return false;
    choices.set(sessionId,choice);
    try{
      if(!current()||!model)return false;
      const authorize=async()=>{
        const source=await this.request('/api/sessions/'+encodeURIComponent(sessionId)+'/history?source=1','GET',undefined,false,false,AbortSignal.timeout(10000));
        return source.deviceId===deviceId&&source.sessionId===sessionId&&source.provider==='dsh'&&source.localId===localId;
      };
      return await this.adapter('dsh').selectSharedModel(localId,model,effort,{current,time,authorize});
    }finally{if(choices.get(sessionId)===choice)choices.delete(sessionId);}
  }
  async readHistoryPage({sessionId,provider,localId,cursor,priorRuntimes},local=false) {
    const m = await this.resolveMapping(sessionId,provider,localId);
    if (!m || m.provider !== provider || m.localId !== localId)
      throw Error("请先在原电脑确认导入这条会话");
    const snapshots=local&&!cursor&&provider==='dsh'?new Map([[m,{cwd:m.cwd,includeModel:true}]]):undefined;
    const page=await runtimeHistoryPage(priorRuntimes??m.historyRuntimes??m.priorRuntimes??[],m,cursor,(segment,inner)=>this.readSegment(segment,inner,snapshots));
    this.localOutputs.record(sessionId,page.items);
    return this.privacyFor(sessionId).page(page);
  }
  async readSegment(segment,cursor,snapshots){
    if(segment.fresh||/^(pending|switch)-/.test(segment.localId))return {items:[],cursor:null};
    const adapter=this.adapter(segment.provider);
    if(segment.provider==='claude')adapter.dirs.set(segment.localId,segment.cwd);
    if(snapshots&&!snapshots.has(segment))snapshots.set(segment,{cwd:segment.cwd});
    const result=await adapter.historyPage(segment.localId,cursor,snapshots?.get(segment)??{cwd:segment.cwd});
    return {...result,items:result.items.map(visibleRuntimeItem)};
  }
  // Remote readers renew a short, bounded lease. Only emit a hint over
  // the bridge that requested it. File paths and contents stay local.
  followRemoteHarness({sessionId,localId}){
    const ws=this.ws;
    if(this.stopped||ws?.readyState!==1)return;
    const watchers=this.remoteHistoryFollows??=new Map();
    const previous=watchers.get(sessionId);
    if(previous?.ws===ws&&previous.localId===localId){previous.timer.refresh();return;}
    previous?.stop();
    if(watchers.size>=16)watchers.values().next().value.stop();
    const controller=new AbortController();
    let pending;
    const stop=()=>{
      if(controller.signal.aborted)return;
      controller.abort();clearTimeout(pending);clearTimeout(timer);
      watchers.delete(sessionId);
    };
    const timer=setTimeout(stop,15000).unref();
    watchers.set(sessionId,{localId,ws,timer,stop});
    const changed=invalid=>{
      if(controller.signal.aborted)return;
      if(invalid)stop();
      const send=()=>{
        pending=undefined;
        if(this.ws!==ws||ws.readyState!==1||this.mappings[sessionId]?.localId!==localId)return stop();
        ws.send(JSON.stringify({type:'dsh-history-changed',sessionId}));
      };
      if(invalid)send();
      else pending??=setTimeout(send,180).unref();
    };
    void this.adapter('dsh').followHistory(localId,controller.signal,changed).then(ok=>{if(!ok)stop();}).catch(stop);
  }
  async readHistoryRequest(request) {
    let reply;
    try {
      const sessions=await this.request('/api/bridge/sessions?sessionId='+encodeURIComponent(request.sessionId),'GET',undefined,true),descriptor=sessions.find(s=>s.id===request.sessionId);
      if(!descriptor||descriptor.provider!==request.provider||descriptor.localId!==request.localId)throw Error('会话已变化 / Session changed');
      if(descriptor?.encryptedChat){const m=await this.resolveMapping(request.sessionId,request.provider,request.localId);m.encryptedChat=true;m.groupChat={...m.groupChat,projectId:descriptor.projectId};this.persist();}
      reply = await this.readHistoryPage({...request,priorRuntimes:descriptor.historyRuntimes??descriptor.priorRuntimes});
      if(request.follow===true&&!request.cursor&&descriptor.provider==='dsh'){
        try{this.followRemoteHarness(request);}catch{/* Polling remains available. */}
      }
      // Metadata only. A separate explicit click requests the file upload.
      // The independent preview can paint first. Never discard a successful
      // catalog just because a slow filesystem needed longer than the preview.
      if(request.projectId)try{reply.outputs=await this.localOutputs.catalog({projectId:request.projectId,sessionId:request.sessionId});}catch{/* File discovery must never prevent reading the conversation. */}
    } catch (error) { reply = {error: error.message.slice(0, 1000)}; }
    if(!reply.error)reply=await this.chatEncryption.history(request,reply);
    await this.request(`/api/bridge/history/${request.requestId}`, 'POST', reply, true);
  }
  async createSession({ projectId, provider, cwd, title }) {
    if (!this.store.device) throw Error("请先绑定当前设备");
    if (!cwd || !existsSync(cwd)) throw Error("请选择存在的工作目录");
    const naming=sessionNameFields(title);
    this.adapter(provider);
    const localId =
      ["codex","cursor","antigravity"].includes(provider)
        ? "pending-" + randomUUID()
        : await this.adapter(provider).create(cwd);
    const s = await this.request("/api/sessions/import", "POST", {
      projectId,
      deviceId: this.store.device.id,
      provider,
      localId,
      title: naming.summary || "新的会话",
      ...(naming.mentionAlias?{mentionAlias:naming.mentionAlias}:{}),
      cwd,
    });
    this.mappings[s.id] = {
      provider,
      localId,
      cwd,
      fresh: true,
      imported: true,
    };
    this.persist();
    return s;
  }
  transportEvents(sessionId,payload,id) {
    const encoded=JSON.stringify(payload);
    if(Buffer.byteLength(encoded)<800000) return [{sessionId,id,payload}];
    const chunks=[];for(let i=0;i<encoded.length;i+=180000) chunks.push(encoded.slice(i,i+180000));
    return chunks.map((data,index)=>({sessionId,id:id+"-"+index,payload:{kind:"fragment",group:id,index,total:chunks.length,data,commandId:payload.commandId,role:payload.role,id:payload.id}}));
  }
  enqueue(sessionId, payload) {
    if (!payload) return;
    if(payload.kind==='usage'&&payload.accounting&&payload.commandId){
      this.outbox.push({sessionId,id:randomUUID(),usage:true,payload:{commandId:payload.commandId,...payload.accounting}});
    }
    this.localOutputs.record(sessionId,[payload]);
    let display=this.privacyFor(sessionId).event(payload);
    if(!display)return;
    this.outbox=compactDshOutbox(this.outbox,sessionId,display,this.uploadingEventIds);
    ({outbox:this.outbox,payload:display}=compactRuntimeOutbox(this.outbox,sessionId,display,this.uploadingEventIds));
    this.outbox.push(...this.transportEvents(sessionId,display,randomUUID()));
    this.persist();
    this.flush().catch(() => {});
  }
  async flush() {
    // Completion must join the active upload, not overtake its final tool/reply.
    if (this.flushing) return this.flushing;
    if (!this.store.deviceToken || !this.outbox.length) return;
    const upload = (async () => {
      while (this.outbox.length) {
        const {sessionId,usage} = this.outbox[0];
        const batch = this.outbox
          .filter((e) => e.sessionId === sessionId && !!e.usage === !!usage)
          .slice(0, 5);
        this.uploadingEventIds=new Set(batch.map(e=>e.id));
        try {
          for(const entry of batch)entry.attempted=true;
          this.persist();
          await this.request(
            usage?"/api/bridge/usage":"/api/bridge/events",
            "POST",
            {
              sessionId,
              events: usage?batch.map(({payload})=>payload):await Promise.all(batch.map(async ({id,payload})=>({id,payload:await this.chatEncryption.event(sessionId,id,payload)}))),
            },
            true,
          );
        } catch (e) {
          if (e.status === 403 || e.status === 404) {
            const ids = new Set(batch.map((e) => e.id));
            this.outbox = this.outbox.filter((e) => !ids.has(e.id));
            this.persist();
            continue;
          }
          throw e;
        } finally {
          this.uploadingEventIds.clear();
        }
        const ids = new Set(batch.map((e) => e.id));
        this.outbox = this.outbox.filter((e) => !ids.has(e.id));
        this.persist();
      }
    })();
    this.flushing = upload;
    try { await upload; }
    finally { if (this.flushing === upload) this.flushing = null; }
  }
  async start() {
    if(this.approvals.closed||!this.approvalRelay.current())this.resetApprovals();
    if(this.skillUpdates.closed)this.skillUpdates=new SkillUpdateBarrier(this);
    if(this.skillExchange.closed)this.skillExchange=new SkillExchange(this);
    this.skills.closed=false;
    this.stopped=false;
    // Install the retry loop before network I/O; a failed first request must not
    // leave a logged-in desktop permanently disconnected.
    if(!this.interval){
      this.interval=setInterval(()=>{
        if(!this.started){void this.resume().catch(()=>{});return;}
        if(!this.ws||this.ws.readyState>=2)void this.connect();
        this.approvalRelay.sync().catch(()=>{});
        this.reportGroupChat();
        void this.chatEncryption.sync().catch(()=>{});
        void this.nasHost.tick()?.catch(()=>{});
        this.skillUpdates.tick().catch(()=>{});
        this.skillExchange.pump().catch(()=>{});
        this.pump().catch(()=>{});
        this.workbench.pump().catch(()=>{});
        this.deviceServices.pump().catch(()=>{});this.scheduler.tick().catch(()=>{});
        this.flush().catch(()=>{});
        this.observe().catch(()=>{});
      },5000);
      this.interval.unref();
    }
    return this.resume();
  }
  async resume() {
    if(this.stopped)return;
    if(this.starting)return this.starting;
    const generation=this.connectionGeneration||0;
    const current=()=>!this.stopped&&(this.connectionGeneration||0)===generation;
    const job=(async()=>{
      await this.recoverBinding?.();
      if(!current()||!this.store.deviceToken)return;
      if(!this.approvalRelay.current()){this.approvals.close();this.resetApprovals();}
      // /recover marks outstanding commands as failed after a process restart.
      // A renewed credential for the same live device only needs a new socket.
      let deviceId=this.store.device?.id??null;
      if(deviceId!==this.recoveredDeviceId){
        try{await this.request('/api/bridge/recover','POST',{},true);}
        catch(error){
          if(error.status!==401||!this.recoverBinding||!current())throw error;
          await this.recoverBinding(true);
          if(!current()||!this.store.deviceToken)return;
          deviceId=this.store.device?.id??null;
          await this.request('/api/bridge/recover','POST',{},true);
        }
        if(!current()||deviceId!==(this.store.device?.id??null))return;
        this.recoveredDeviceId=deviceId;
      }
      this.started=true;
      await this.skillExchange.start?.();
      if(!current())return;
      await this.connect();
    })().catch(error=>{
      if(current())this.notify({type:'bridge-status',online:false,error:error.message});
      throw error;
    }).finally(()=>{if(this.starting===job)this.starting=null;});
    this.starting=job;return job;
  }
  retryConnection(delay) {
    clearTimeout(this.reconnect);
    if(!this.stopped)this.reconnect=setTimeout(()=>void this.resume().catch(()=>{}),delay);
    this.reconnect?.unref();
  }
  async antigravityForkCapabilities() {
    if (!this.store.device?.runtimes?.includes('antigravity')) return [];
    try {
      return await this.adapter('antigravity').supportsFork?.() ? ['antigravity-fork-v1'] : [];
    } catch {
      // A missing runtime or terminal backend must not prevent the bridge from connecting.
      return [];
    }
  }
  async connect() {
    if(this.stopped||this.ws?.readyState===0||this.ws?.readyState===1)return;
    if(this.connecting)return this.connecting;
    const generation=this.connectionGeneration||0;
    const current=()=>!this.stopped&&(this.connectionGeneration||0)===generation;
    const job=(async()=>{
      try {
        const forkCapabilities=await this.antigravityForkCapabilities();
        if(!current())return;
        const {ticket}=await this.request('/api/ws-ticket','POST',this.onClientRelease?{clientReleases:true}:{},true);
        if(!current())return;
        const url=new URL(this.store.endpoint);
        url.protocol=url.protocol==='https:'?'wss:':'ws:';
        url.pathname='/events';url.search='ticket='+encodeURIComponent(ticket);
        const socket=this.ws=new WebSocket(url,{handshakeTimeout:15000});
        socket.on('open',()=>{
          if(!current()||this.ws!==socket){socket.close();return;}
          clearTimeout(this.reconnect);
          socket.send(JSON.stringify({type:'bridge-ready',memberAntigravity:this.memberAntigravity,capabilities:['session-runtime-switch-v1','session-context-clear-v1','session-outputs-v1','session-history','workbench-v1','runtime-quota-v1','codex-project-quota-v1','project-runtime-quota-v1','task-dispatch-v1','flow-v1','file-access-v1','nas-http-v1','nas-transfer-v1','nas-original-v1','skills-sync-v1','skills-exchange-v1','device-schedules-v1','folder-attachments-v1','folder-attachments-v2','group-chat-v1','session-mentions-v1','encrypted-chat-v1','queue-edit-v1','antigravity-steer-v1',...forkCapabilities]}));
          void this.nasHost.tick(true)?.catch(()=>{});
          this.approvalRelay.sync().catch(()=>{});
        this.reportGroupChat();
          this.notify({type:'bridge-status',online:true});
          this.skillUpdates.invalidate();
          this.skillExchange.pump().catch(()=>{});
          this.pump().catch(()=>{});
          this.workbench.defaultWorkspaces.invalidate();
          this.workbench.pump().catch(()=>{});
          this.deviceServices.pump().catch(()=>{});this.scheduler.tick().catch(()=>{});
        });
        socket.on('message',async b=>{
          if(!current()||this.ws!==socket)return;
          try {
            const e=JSON.parse(b);
            if(e.type==='client-release'){this.onClientRelease?.(e);return;}
            if(e.type==='nas-changed'){void this.nasHost.tick(true)?.catch(()=>{});return;}
            if(e.type==='nas-transfer-listen'){void this.nasHost.enableTransfers(e);return;}
            if(e.type==='nas-transfer-job'){void this.nasHost.transferJob(e);return;}
            if(e.type==='nas-resource'){void this.nasHost.resolveExisting(e);return;}
            if(e.type==='runtime-approvals-changed')void this.approvalRelay.sync().catch(()=>{});
            if(e.type==='skills-changed')this.skillUpdates.invalidate();
            if(e.type==='commands'){
              // Guidance only touches the command queue. Avoid four unrelated
              // sync requests on both the request and acknowledgement wakeups.
              if(e.guidance===true){await this.pump();return;}
              const commands=this.pump();
              this.workbench.defaultWorkspaces.invalidate();
              void this.deviceServices.pump().catch(()=>{});
              this.scheduler.tick().catch(()=>{});
              void this.skillExchange.pump().catch(()=>{});
              void this.workbench.pump().catch(()=>{});
              await commands;
            }
            if(e.type==='session-history')await this.readHistoryRequest(e);
            if(e.type==='session-output-upload')void this.localOutputs.uploadRequested(e).catch(()=>{});
            if(e.type==='cancel'){
              const pending=this.pendingClaims.get(e.commandId);
              if(pending)pending.cancelled=true;
              const task=this.busy.get(e.commandId);
              if(task){this.cancelledCommands ||= new Set();this.cancelledCommands.add(e.commandId);await this.adapter(task.provider).cancel(task.localId);}
            }
          }catch{}
        });
        socket.on('error',()=>{});
        socket.on('close',()=>{
          this.remoteHistoryFollows?.forEach(w=>{if(w.ws===socket)w.stop();});
          if(!current()||this.ws!==socket)return;
          this.notify({type:'bridge-status',online:false});this.retryConnection(4000);
        });
      }catch(error){
        if(!current())return;
        this.notify({type:'bridge-status',online:false,error:error.message});
        if(error.status===401&&this.recoverBinding){
          this.started=false;
          await this.recoverBinding(true).catch(()=>{});
        }
        if(current())this.retryConnection(5000);
      }
    })().finally(()=>{if(this.connecting===job)this.connecting=null;});
    this.connecting=job;return job;
  }
  reportGroupChat(){if(this.ws?.readyState===1)this.ws.send(JSON.stringify({type:'group-chat-state',...groupChatState(this)}));}
  async pump() {
    if (this.stopped) return;
    // Preserve wakeups received while a previous queue snapshot is in flight.
    if (this.pumping) { this.pumpRequested = true; return; }
    if(!this.skillUpdates.available&&!this.busy.size&&!this.pendingClaims.size){void this.skillUpdates.tick().catch(()=>{});return;}
    this.pumping = true;
    const generation=this.connectionGeneration;
    const retryNextPoll=new Set();
    try {
      do {
        this.pumpRequested = false;
        const commands = await this.request(
          "/api/bridge/commands",
          "GET",
          undefined,
          true,
        );
        this.chatEncryption.resolveQueuedVisibility(commands);
        const deferredParents = new Set();
        // A committed claim disappears from the queue before the device receives its reply.
        const candidates=new Map(commands.map(c=>[c.id,c]));
        for(const [id,pending] of this.pendingClaims)candidates.set(id,pending.command);
        for (const c of candidates.values()) {
          if(this.stopped||this.connectionGeneration!==generation)return;
          if(retryNextPoll.has(c.id))continue;
          const pending=this.pendingClaims.get(c.id);
          if(this.store?.pendingSteerReceipts?.[c.id]||this.store?.pendingSecurityReports?.[c.id])continue;
          const running=[...this.busy.entries()].find(([,t])=>t.provider===c.provider&&t.localId===c.local_id);
          if(running){
            if(pending||c.options?.delivery!=='steer'||deferredParents.has(running[0]))continue;
            // A guide skipped here still precedes later entries even if another
            // session's claim gives the first guide time to finish preparing.
            if(this.steeringParents.has(running[0])||this.adapter(c.provider).canSteer?.(c.local_id)===false){
              deferredParents.add(running[0]);
              continue;
            }
          }else if(!this.skillUpdates.available&&!pending)continue;
          const m = pending ? pending.mapping : await this.resolveMapping(c.session_id,c.provider,c.local_id).catch(()=>null);
          if(this.stopped||this.connectionGeneration!==generation)return;
          const ordinaryClaim = running ? null : pending || {attempt:randomUUID(),command:c,mapping:m};
          if(ordinaryClaim)this.pendingClaims.set(c.id,ordinaryClaim);
          const steerAttempt=running ? randomUUID() : undefined;
          const claim={contextClearV1:true,expectedLocalId:c.local_id,revision:c.options?.queueRevision,expectedParentId:running?.[0]||null,steerAttempt,claimAttempt:ordinaryClaim?.attempt};
          let claimed;
          try {
            if(ordinaryClaim&&!pending)this.traceCommand?.(c.id,'requesting claim');
            claimed=await this.request(`/api/bridge/commands/${c.id}/claim`,'POST',claim,true);
            if(ordinaryClaim&&claimed?.ok!==true)throw Error('Missing claim acknowledgement');
          }
          catch(error){
            if(this.stopped||this.connectionGeneration!==generation)return;
            if(ordinaryClaim){
              const uncertain=!error.status||error.status===401||error.status===408||error.status===429||error.status>=500;
              if(uncertain){
                if(!pending)this.traceCommand?.(c.id,'claim response unconfirmed ('+(error.status||'transport')+'), retrying');
                retryNextPoll.add(c.id);
                continue;
              }
              if(pending)this.traceCommand?.(c.id,'claim retry rejected (HTTP '+error.status+')');
              this.pendingClaims.delete(c.id);
            }
            if(error.status===409)continue;
            if(steerAttempt && (!error.status || error.status>=500)){
              // The device never dispatched this attempt, even if the claim reached the server.
              this.deferSteerReceipt(c.id,{steerAttempt,parentId:running[0],retry:true,unclaimed:true});
            }
            throw error;
          }
          if(this.stopped||this.connectionGeneration!==generation)return;
          this.pendingClaims.delete(c.id);
          if(ordinaryClaim)this.traceCommand?.(c.id,pending?'claim confirmed after retry':'claim confirmed');
          if(claimed.taskDispatch)c.options={...c.options,taskDispatch:claimed.taskDispatch};
          if(claimed.steer){
            // Await a runtime's acknowledgement independently of work on other sessions.
            this.steeringParents.set(claimed.parentId,c.id);
            const release=()=>{
              if(this.steeringParents.get(claimed.parentId)!==c.id)return;
              this.steeringParents.delete(claimed.parentId);
              void this.pump().catch(()=>{});
            };
            void this.deliverGuidance(c,m,claimed,claim,release).finally(release).catch(()=>{});
            continue;
          }
          if (!m || m.localId !== c.local_id || m.provider !== c.provider) {
            const result={status:'failed',error:'此会话尚未在本机确认导入，请在本机重新导入'};
            try{await this.request(`/api/bridge/commands/${c.id}/finish`,'POST',result,true);}
            catch{
              this.store.pendingFinish ||= {};
              this.store.pendingFinish[c.id]=result;
              this.save();
            }
            continue;
          }
          if(ordinaryClaim?.cancelled){this.cancelledCommands ||= new Set();this.cancelledCommands.add(c.id);}
          this.busy.set(c.id, m);this.reportGroupChat();
          this.execute(c, m).catch(() => {});
        }
      } while (this.pumpRequested && !this.stopped && (this.skillUpdates.available || this.busy.size));
    } finally {
      this.pumping = false;
    }
  }
  async deliverGuidance(c,m,claimed,{expectedParentId,steerAttempt},onSteerSubmitted) {
    const {parentId}=claimed;
    const receipt = {parentId,steerAttempt};
    try {
      if(!m||parentId!==expectedParentId||m.provider!==c.provider||m.localId!==c.local_id||!this.busy.has(parentId))throw Error('Turn has finished');
      // Earlier servers cannot distinguish an unconfirmed native send from success.
      if(m.provider==='antigravity'&&!claimed.steerReceiptsV2)throw Error('Server requires queued continuation');
      const prepared=await prepareCommand(this,c,m);
      if(!this.busy.has(parentId))throw Error('Turn has finished');
      await this.adapter(m.provider).steer(m.localId,prepared.prompt,{...prepared.options,expectedParentId:parentId,onSteerSubmitted});
    } catch (error) {
      if(error.code==='WANWU_STEER_UNCONFIRMED')receipt.unconfirmed=true;
      else {
        receipt.retry=true;
        if(error.code==='WANWU_STEER_BOUNDARY_CLOSED')receipt.unclaimed=true;
      }
    }
    try { await this.request(`/api/bridge/commands/${c.id}/steered`,'POST',receipt,true); }
    catch {
      // Retry only the receipt. Replaying an accepted input runs it twice.
      this.deferSteerReceipt(c.id,receipt);
    }
  }
  async execute(c, m) {
    let result = { status: "done" };
    const flow=c.options?.flowStep;
    const encrypted=!!(m.encryptedChat||flow?.encrypted||c.options?.groupChat?.encryptedMessage||c.options?.taskDispatch?.secureTask||c.options?.secureCommand),finals=new Map();
    const questions=relayTextQuestions(this,c,m,encrypted);
    try {
      if(this.cancelledCommands?.has(c.id))throw Object.assign(Error('任务已停止 / Task stopped'),{code:'WANWU_CANCELLED'});
      authorizeDispatchedCommand(this,c,m);
      // A runtime handoff may only read segments after the most recent /clear.
      // The full transcript remains available to the normal history viewer.
      const snapshots=new Map();
      const context=m.needsContinuation&&m.priorRuntimes?.length?await continuationText(async cursor=>{
        const segments=m.priorRuntimes;
        const page=await runtimeHistoryPage(segments.slice(0,-1),segments.at(-1),cursor,(segment,inner)=>this.readSegment(segment,inner,snapshots));
        return this.privacyFor(c.session_id).page(page);
      },this.privacyFor(c.session_id).secrets):'';
      const adapter = this.adapter(m.provider);
      const provisional = /^(pending|switch)-/.test(m.localId);
      const missingFreshHandle = m.fresh && ['codex','cursor','antigravity'].includes(m.provider) && !adapter.fresh.has(m.localId);
      if (!provisional && !m.pendingNativeId && m.fresh && m.nativeRunAttempted && (missingFreshHandle || m.provider === 'claude')) {
        if (await adapter.hasSession(m.localId, m.cwd)) m.fresh = false;
      }
      if (m.pendingNativeId || m.localId.startsWith('switch-') || (m.provider === 'antigravity' && provisional) || (m.fresh && missingFreshHandle)) {
        this.traceCommand?.(c.id,'resolving native session ID');
        const expectedLocalId=m.localId;
        const localId=m.pendingNativeId || await adapter.create(m.cwd,c.options);
        m.pendingNativeId=localId;
        this.persist();
        this.traceCommand?.(c.id,'reporting native session ID');
        await this.request(
          `/api/bridge/sessions/${c.session_id}/local-id`,
          "POST",
          { localId,expectedLocalId },
          true,
        );
        this.traceCommand?.(c.id,'native session ID confirmed');
        m.localId = localId;
        delete m.pendingNativeId;
        this.persist();
      }
      if (m.provider === 'claude') adapter.dirs.set(m.localId, m.cwd);
      this.traceCommand?.(c.id,'preparing command');
      const prepared=await prepareCommand(this,c,m);
      if(this.cancelledCommands?.has(c.id))throw Object.assign(Error('任务已停止 / Task stopped'),{code:'WANWU_CANCELLED'});
      if (m.fresh && adapter.hasSession) { m.nativeRunAttempted = true; this.persist(); }
      this.traceCommand?.(c.id,'command prepared, starting runtime');
      const run = await this.adapter(m.provider).run(
        m.localId,
        prepared.prompt+context,
        (p) => {
          if(!p)return;
          p=visibleRuntimeItem(p);
          questions.event(p);
          if((flow||encrypted)&&p.role==='assistant'&&p.id&&['message','delta'].includes(p.kind)){const previous=finals.get(p.id);finals.set(p.id,{phase:p.phase||previous?.phase,text:p.kind==='delta'?(previous?.text||'')+(p.text||''):(p.text||'')});}
          this.enqueue(c.session_id, {...p, commandId:p.commandId||c.id});
          if(outputReferences(p,m.cwd).length)this.queueOutputCatalog(c);
          if(!encrypted&&(c.options?.groupChat||requestsImageChatDelivery(c.prompt))&&(generatedImageEvent(p)||p.activity==='connection'))void this.catalogOutputs(c);
        },
        {...prepared.options,cwd:m.cwd,traceCommand:this.traceCommand,onSteerReady:()=>void this.pump().catch(()=>{})},
      );
      if (!run?.cancelled || !m.nativeRunAttempted) m.fresh = false;
      if(!run?.cancelled){delete m.needsContinuation;delete m.nativeRunAttempted;}
      result.status = run?.cancelled ? "cancelled" : "done";
      if(flow&&!run?.cancelled){
        const answers=[...finals.values()].filter(m=>m.text?.trim()&&m.phase!=='commentary');
        const final=answers.findLast(m=>m.phase==='final_answer')||answers.at(-1);
        if(final){
          const text=redactSecretValues(final.text,{secrets:this.privacyFor(c.session_id).secrets});
          if(text.length>24000)throw Error('编排交付内容过长，请改用共享文件 / Handoff exceeds 24,000 characters');
          result.flowOutput=encrypted?{secure:await this.chatEncryption.ring().encrypt(c.project_id,['flow',flow.id,flow.key],{text})}:{text};
        }
      }
      if(encrypted&&!run?.cancelled&&(c.options?.groupChat||c.options?.taskDispatch?.returnToChat)){const rows=[...finals.values()].filter(m=>m.text&&m.phase!=='commentary'),answer=(rows.filter(m=>m.phase==='final_answer').at(-1)||rows.at(-1))?.text||'任务已结束 / Task finished';this.store.encryptedChatFinals||={};this.store.encryptedChatFinals[c.id]={c,text:answer};this.save();await this.chatEncryption.final(c,answer);delete this.store.encryptedChatFinals[c.id];this.save();}

    } catch (e) {
      // Metadata recovery is bookkeeping, not part of finishing a failed task.
      // A stalled runtime read must not keep every client showing "working".
      if(!m.needsContinuation&&!m.pendingNativeId&&!m.nativeRunAttempted&&!m.localId.startsWith('switch-'))void Promise.resolve().then(()=>this.adapter(m.provider).metadata(m.localId)).then(()=>{
        m.fresh = false;
        this.persist();
      }).catch(()=>{});
      const cancelled=e?.code==='WANWU_CANCELLED';
      const error=redactSecretValues(String(e?.message||e||'Task failed'),{secrets:this.privacyFor(c.session_id).secrets}).slice(0,2000);
      result = {status:cancelled?'cancelled':'failed',error:cancelled?'任务已停止 / Task stopped':encrypted?ENCRYPTED_COMMAND_ERROR:error};
      if(encrypted&&!cancelled){
        let timer;
        try {
          result.secureError=await Promise.race([
            this.chatEncryption.commandError(c,error),
            new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Error encryption timed out')),3000);}),
          ]);
        } catch { /* Never publish plaintext or leave the run busy if its key is unavailable. */ }
        finally {clearTimeout(timer);}
      }
    } finally {
      await questions.finish(result.status);
      this.skillExchange.release(c.id);
      this.busy.delete(c.id);this.reportGroupChat();
      this.cancelledCommands?.delete(c.id);
      this.persist();
      try {
        // Catalog the current run's outputs even if nobody opened its transcript.
        // Only metadata is shared; file contents stay local until requested.
        try{result.outputs=await this.commandOutputs(c);}catch{}
        if(this.store.pendingSecurityReports?.[c.id])throw Error('Security report is waiting to sync');
        if(this.store.encryptedChatFinals?.[c.id])throw Error('Encrypted final reply is waiting to sync');
        await this.flush();
        if (this.outbox.length) throw Error('Task messages are still waiting to sync');
        await this.request(
          `/api/bridge/commands/${c.id}/finish`,
          "POST",
          result,
          true,
        );
      } catch {
        this.store.pendingFinish ||= {};
        this.store.pendingFinish[c.id] = result;
        this.save();
      }
      if(!encrypted)void this.syncSessionTitle(c.session_id,m);
      this.pump().catch(() => {});
    }
  }
  queueOutputCatalog(c,delay=500) {
    if(this.stopped)return;
    this.outputCatalogTimers ||= new Map();
    if(this.outputCatalogTimers.has(c.id))return;
    const timer=setTimeout(()=>{this.outputCatalogTimers.delete(c.id);void this.catalogOutputs(c);},delay);
    timer.unref?.();this.outputCatalogTimers.set(c.id,timer);
  }
  async commandOutputs(c) {
    if(this.stopped)return [];
    // Keep each file attached to its actual originating command.
    return this.localOutputs.catalog({projectId:c.project_id,sessionId:c.session_id,commandId:c.id});
  }
  async catalogOutputs(c) {
    if(this.stopped)return;
    this.outputCatalogs ||= new Map();
    if(this.outputCatalogs.has(c.id)){this.outputCatalogs.get(c.id).again=true;return;}
    const state={again:false};this.outputCatalogs.set(c.id,state);
    try {
      do {
        state.again=false;
        const files=await this.commandOutputs(c);
        await this.flush();
        if(files.length&&!this.stopped)await this.request(`/api/bridge/sessions/${c.session_id}/outputs`,'POST',{commandId:c.id,files},true);
      } while(state.again&&!this.stopped);
    } catch {/* Completion/reconnection retries the catalog without rerunning the model. */}
    finally {this.outputCatalogs.delete(c.id);}
  }
  async syncSessionTitle(sessionId,m) {
    if(!m.autoTitle||m.localId.startsWith('pending-'))return;
    try {
      const info=await this.adapter(m.provider).metadata(m.localId);
      // Only use Runtime titles, never the wrapped first prompt with sender metadata.
      const title=(m.provider==='codex'?info.name:info.customTitle||info.summary)?.trim().slice(0,160);
      if(title&&title!==m.syncedTitle){this.enqueue(sessionId,{kind:'session-title',title});m.syncedTitle=title;this.persist();}
    } catch { /* A missing title must not change the result of the user's task. */ }
  }
  deferSteerReceipt(id,receipt) {
    this.store.pendingSteerReceipts ||= {};
    this.store.pendingSteerReceipts[id]=receipt;
    this.save();
  }
  async observe() {
    if (this.observing || this.stopped) return;
    this.observing = true;
    try {
      await retrySecurityReports(this);
      for (const [id, receipt] of Object.entries(this.store.pendingSteerReceipts || {})) {
        if(this.store.pendingSecurityReports?.[id])continue;
        try { await this.request(`/api/bridge/commands/${id}/steered`,'POST',receipt,true); }
        catch(e){if(![403,404].includes(e.status))continue;}
        delete this.store.pendingSteerReceipts[id];
        this.save();
        if(receipt.retry)void this.pump().catch(()=>{});
      }
      for (const [id, result] of Object.entries(
        this.store.pendingFinish || {},
      )) {
        try {
          if(this.store.pendingSecurityReports?.[id])continue;
          // Retry the encrypted reply while its command is still authorized.
          const pending=this.store.encryptedChatFinals?.[id];if(pending){await this.chatEncryption.final(pending.c,pending.text);delete this.store.encryptedChatFinals[id];result.status='done';delete result.error;delete result.secureError;this.save();}
          // Retry the transcript first as well, including after a network failure.
          await this.flush();
          if (this.outbox.length) return;
          await this.request(
            `/api/bridge/commands/${id}/finish`,
            "POST",
            result,
            true,
          );
          delete this.store.pendingFinish[id];
          this.save();
        } catch (e) {
          if ([403,404,409].includes(e.status)) {
            delete this.store.encryptedChatFinals?.[id];
            delete this.store.pendingFinish[id];
            this.save();
          }
        }
      }
    } finally {
      this.observing = false;
    }
  }
  stop() {
    this.historyFollow?.abort();
    this.remoteHistoryFollows?.forEach(w=>w.stop());
    this.nasHost.stop();
    this.skillUpdates.stop();
    this.skillExchange.stop();
    this.skills.stop();
    this.announcements.stop();
    this.stopped = true;
    this.pendingClaims.clear();
    for(const timer of this.outputCatalogTimers?.values()||[])clearTimeout(timer);
    this.outputCatalogTimers?.clear();
    this.connectionGeneration=(this.connectionGeneration||0)+1;
    this.starting=null;this.connecting=null;
    clearInterval(this.interval);this.interval=null;
    clearTimeout(this.reconnect);
    const socket=this.ws;this.ws=null;socket?.close();
    for (const a of Object.values(this.adapters)) a.close();
    this.approvals.close();
    this.recoveredDeviceId=undefined;
    this.started = false;
  }
}

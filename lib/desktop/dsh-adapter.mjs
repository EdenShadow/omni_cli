import {tmpdir} from 'node:os';
import {redactSecretValues as redactSecrets} from '../shared/conversation-privacy.mjs';
import {spawnRuntime,runtimeSearchPath} from './runtime-launch.mjs';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {readFileSync,mkdirSync,writeFileSync,mkdtempSync,rmSync,watch} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {desktopDshLaunch,dshModelProfiles} from './dsh-desktop.mjs';
import {dshItems,DshStream} from '../shared/dsh-content.mjs';
import {nativeItemPage} from './runtime-history.mjs';
import {runtimeAnswerValues} from '../shared/runtime-questions.mjs';
import {askRuntimeQuestion} from './runtime-question-flow.mjs';
import {bundledNode,dshHome,dshHostPlugin} from './dsh-paths.mjs';
import {DshUsage} from './token-usage.mjs';
import {DshRunCompletion} from './dsh-run-completion.mjs';
import {runtimeSessionTitle} from '../shared/runtime-session-title.mjs';
import {DshStreamRelay} from './dsh-stream-relay.mjs';
import {dshSharingSettings} from './dsh-sharing-settings.mjs';
import {connectDshPeer} from './dsh-peer.mjs';
export class DshAdapter {
  constructor(executable,ask,{provider='dsh',environment=()=>({}),patches=[],beforeStart=()=>{},beforeModels=()=>{},modelProfiles=()=>[],home=()=>dshHome(provider),node=()=>bundledNode()}={}){
    Object.assign(this,{executable,ask,provider,environment,patches,beforeStart,beforeModels,modelProfiles,home,node});this.pending=new Map();this.running=new Map();this.approvals=new Map();
  }
  async start(){
    if(this.closed)throw Error('DSH 已停止');
    if(this.starting)return this.starting;
    this.starting=(async()=>{
      await this.beforeStart();
      if(this.closed)throw Error('DSH 已停止');
      const home=this.home();mkdirSync(home,{recursive:true,mode:0o700});
      const plugin=dshHostPlugin();
      const env={...process.env,...this.environment(),DSH_HOME:home,WANWU_AI_RUNTIME_PROVIDER:this.provider,DSH_TELEMETRY_DISABLED:'1'};
      delete env.ELECTRON_RUN_AS_NODE;
      // Nested launches must not inherit another runtime's session identity.
      delete env.CODEX_THREAD_ID;delete env.CLAUDE_SESSION_ID;
      // External executables keep their launcher; the internal copy uses a
      // packaged Node binary and therefore works without Homebrew or Node.
      const executable=typeof this.executable==='function'?this.executable():this.executable;
      if(!executable)throw Error('未找到 DeepSeek Harness，请确认安装已完成后重试');
      const js=/\.(?:mjs|cjs|js)$/.test(executable);
      const desktop=this.provider==='dsh'?desktopDshLaunch(executable):null;
      if(!desktop&&this.provider==='dsh'&&/^deepseek harness(?:\.exe)?$/i.test(path.basename(executable)))
        throw Error('无法加载 DeepSeek Harness 桌面版的命令行入口，请在更新完成后重试');
      const command=desktop?.command||(js?(this.provider==='wanwu'?this.node():'node'):executable);
      env.PATH=[...(this.provider==='wanwu'?[path.dirname(this.node())]:[]),runtimeSearchPath({env})].join(path.delimiter);
      const patches=typeof this.patches==='function'?this.patches():this.patches;
      // Desktop and Omni CLI can share DSH_HOME and have different plugin paths.
      const overlayDir=this.privateOverlay?mkdtempSync(path.join(tmpdir(),'wanwu-dsh-host-')):null;
      const overlay=path.join(overlayDir||home,'.wanwu-host.patch.yml');
      const args=[...(desktop?.args||(js?[executable]:[])),'web',...patches.flatMap(p=>['--patch',p]),'--patch',overlay,'--no-open','--host','127.0.0.1','--port','0'];
      const removeOverlay=()=>{if(overlayDir)rmSync(overlayDir,{recursive:true,force:true});};
      let child;
      try{
        writeFileSync(overlay,JSON.stringify([{insert:[{id:'wanwu-host',name:pathToFileURL(plugin).href}]},{id:'hmr',disabled:true}]),{mode:0o600});
        child=this.child=spawnRuntime(command,args,{env,electronNode:!!desktop,stdio:['pipe','ignore','pipe','pipe']});
      }catch(error){removeOverlay();throw error;}
      if(overlayDir)child.once('close',removeOverlay);
      // Never forward raw startup logs: they may contain provider credentials.
      child.stderr.on('data',()=>{});
      const ready=new Promise((resolve,reject)=>{this.ready={resolve,reject};});
      createInterface({input:child.stdio[3]}).on('line',line=>{try{void this.receive(JSON.parse(line));}catch{}});
      child.once('error',()=>{if(this.child===child)this.fail(Error('DSH 启动失败，请检查安装和本机配置'));});
      child.once('exit',code=>{if(this.child===child)this.fail(Error(`DSH 已退出（${code??'停止'}），请重试或检查本机配置`));});
      const timer=setTimeout(()=>{this.fail(Error('DSH 启动超时，请检查版本与本机配置'));child.kill('SIGTERM');},60000);
      try{await ready;}finally{clearTimeout(timer);}
    })();
    try{await this.starting;}catch(e){this.starting=null;throw e;}
  }
  fail(error){this.ready?.reject(error);this.ready=null;for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(error);}this.pending.clear();for(const r of this.running.values()){r.admission?.abort(error);r.reject(error);}this.running.clear();for(const a of this.approvals.values())a.abort();this.approvals.clear();this.starting=null;this.child=null;}
  async rpc(method,params={}){
    if(this.provider==='wanwu'&&['models','configure'].includes(method)){await this.beforeModels();params={...params,modelProfiles:this.modelProfiles()};}
    if(!this.peer&&this.provider==='dsh'&&['models','configure','quota'].includes(method))params={...params,modelProfiles:dshModelProfiles(this.home())};
    const peer=this.peer;
    if(!peer)await this.start();
    const channel=peer||this.child?.stdin;
    if(!channel?.writable)throw Error('DSH 连接已关闭');
    const id=randomUUID();return new Promise((resolve,reject)=>{
      const timer=method==='drain-writer'?undefined:setTimeout(()=>{this.pending.delete(id);reject(Error('DSH 操作超时'));},60000);
      this.pending.set(id,{resolve,reject,timer,channel});channel.write(JSON.stringify({id,method,params})+'\n',error=>{if(error){clearTimeout(timer);this.pending.delete(id);reject(Error('DSH 连接已关闭'));}});
    });
  }
  async receive(m){
    if(m.method==='ready'){this.ready?.resolve();this.ready=null;return;}
    if(m.id){const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);clearTimeout(p.timer);
      if(!m.error){p.resolve(m.result);return;}
      if(m.error.code==='session/writer-held'||/already owned by an active write handle/i.test(m.error.message)){
        p.reject(Object.assign(Error('另一个入口正占用这条 DeepSeek Harness 会话。'),{code:'session/writer-held'}));
      }else p.reject(Error(redactSecrets(m.error.message)));
      return;}
    const p=m.params||{},run=this.running.get(p.sessionId);
    if(m.method==='approval-cancel'){this.approvals.get(p.id)?.abort();return;}
    if(m.method==='permission'||m.method==='question'){
      const abort=new AbortController();this.approvals.set(p.id,abort);
      try{
        const ask=details=>m.method==='question'?askRuntimeQuestion(this.ask,details,run?.emit):this.ask(details);
        const value=run?await ask({provider:this.provider,requestId:p.id,signal:abort.signal,approvalScope:run.options.approvalScope,commandId:run.options.commandId,projectId:run.options.projectId,kind:m.method==='question'?'question':'permission',title:m.method==='question'?'DSH 需要你的回答':'DSH 请求操作权限',detail:[p.toolName,p.reason].filter(Boolean).join('\n'),questions:p.questions}):false;
        const answer=m.method==='question'&&value!==false?{answers:(p.questions||[]).map((q,i)=>{const values=runtimeAnswerValues(value,q,i),labels=new Set((q.options||[]).map(o=>o.label));return {id:q.id,selected:values.filter(v=>labels.has(v)),custom:values.filter(v=>!labels.has(v)).join('\n')};})}:value;
        await this.rpc('answer',{id:p.id,answer});
      }catch{await this.rpc('answer',{id:p.id,answer:false}).catch(()=>{});}finally{this.approvals.delete(p.id);}return;
    }
    if(!run)return;
    if(m.method==='stream'){
      const items=run.stream.accept(p.frame);
      if(run.relay)run.relay.push(items);else items.forEach(run.emit);
    }
    if(m.method==='event'){
      if(run.seen.has(p.event.seq))return;
      run.seen.add(p.event.seq);
      run.relay?.flush();
      dshItems(p.sessionId,p.event,{attemptId:run.stream.current}).forEach(run.emit);
      if(['assistant/message','assistant/attempt'].includes(p.event.type)){
        const accounting=run.usage.accept(p.event);if(accounting)run.emit({kind:'usage',accounting});
      }
      const reason=run.completion.accept(p.event);if(reason)this.finishRun(run,reason);
    }
    if(m.method==='status'){
      if(p.status==='idle')void this.checkRun(p.sessionId,run);
    }
  }
  finishRun(run,reason){
    if(run.settled)return;run.relay?.flush();run.settled=true;
    if(reason.kind==='error')run.reject(Error(redactSecrets(reason.error?.message||'DSH 请求失败')));
    else if(reason.kind==='blocked')run.reject(Error('DSH 未执行本次请求，请检查权限或会话配置'));
    else if(['completed','max-tokens','interrupted','aborted'].includes(reason.kind))run.resolve({cancelled:run.cancelled||['interrupted','aborted'].includes(reason.kind)});
    else run.reject(Error('DSH 本轮已结束，但未确认请求成功完成'));
  }
  async checkRun(id,run){
    if(run.checking||run.settled||!run.accepted||this.running.get(id)!==run)return;
    run.checking=true;
    try{
      const state=await this.rpc('run-state',{sessionId:id,requestId:run.requestId});
      if(!state.reason||run.settled||this.running.get(id)!==run)return;
      for(const event of state.events||[])await this.receive({method:'event',params:{sessionId:id,event}});
      this.finishRun(run,state.reason);
    }catch{/* A failed read is not completion. The live stream and next check remain active. */}
    finally{run.checking=false;}
  }
  async list(cursor=0){const {items}=await this.rpc('list');const start=Number(cursor)||0,visible=items.filter(i=>!i.parentSessionId),rows=visible.slice(start,start+80);return {sessions:rows.map(s=>({provider:this.provider,localId:s.sessionId,cwd:s.cwd,title:runtimeSessionTitle(s.projections?.values?.title)||'新的 DSH 会话',updated:s.updatedAt})),cursor:start+80<visible.length?String(start+80):null};}
  async metadata(id){const s=await this.rpc('inspect',{sessionId:id});return {...s.meta,cwd:s.meta.cwd,customTitle:runtimeSessionTitle([...s.events].reverse().find(e=>e.type==='session/title')?.data.title)};}
  async historyPage(id,cursor=null,snapshot={}){
    const events=snapshot.events??=(await this.rpc('inspect',{sessionId:id})).events;
    return nativeItemPage(events,cursor,event=>String(event.seq),event=>dshItems(id,event));
  }
  async history(id){const s=await this.rpc('inspect',{sessionId:id});return s.events.flatMap(e=>dshItems(id,e));}
  async create(cwd){return (await this.rpc('create',{cwd,sessionId:randomUUID()})).sessionId;}
  async fork(id,cwd,title){if(this.running.has(id))throw Error('请先结束当前任务');const source=await this.metadata(id);if(cwd&&path.resolve(cwd)!==path.resolve(source.cwd))throw Error('DSH 分支保留原会话的工作目录，请选择原目录');const result=await this.rpc('fork',{sessionId:id});if(title)await this.rpc('rename',{sessionId:result.sessionId,title});return result.sessionId;}
  quota(model){return this.rpc('quota',{model});}
  async models(){
    const catalog=await this.rpc('models');
    const groups=this.provider==='wanwu'&&catalog.groups.some(g=>g.id.startsWith('wanwu-quikwin'))?catalog.groups.filter(g=>g.id.startsWith('wanwu-quikwin')):catalog.groups;
    return groups.flatMap(g=>g.models.map(m=>{
      const efforts=(m.reasoning?.efforts||[]).map(e=>e.id);
      return {id:g.id+'::'+m.id,name:m.name,description:m.description,default:catalog.default?.provider===g.id&&catalog.default?.model===m.id,efforts,defaultEffort:m.reasoning?.defaultEffort||(this.provider==='wanwu'&&efforts.includes('high')?'high':undefined)};
    }));
  }
  content(prompt,images=[]){return [{type:'text',text:prompt},...images.map(file=>({type:'image',mediaType:({'.png':'image/png','.webp':'image/webp','.gif':'image/gif'})[path.extname(file).toLowerCase()]||'image/jpeg',data:readFileSync(file).toString('base64')}))];}
  async acquireWriter(id,run){
    const {signal}=run.admission;
    // Only retry native ownership of this ID. Replaying configure or prompt
    // could change session settings twice or submit the user's input twice.
    const update=(status,text)=>run.emit({id:'dsh-writer:'+run.requestId,kind:'tool',role:'system',activity:'writerWait',label:'DeepSeek Harness',status,text});
    let waiting=false,interval=500;
    try{
      for(;;){
        signal.throwIfAborted();
        try{
          await this.rpc('acquire-writer',{sessionId:id});
          signal.throwIfAborted();
          break;
        }catch(error){
          if(error.code!=='session/writer-held')throw error;
        }
        const env=this.environment();
        const peer=await connectDshPeer(this.home(),id,signal,m=>void this.receive(m),socket=>{
          const failure=Error('与原生 Harness 的共享连接已关闭，请查看原会话确认执行结果。');
          for(const [key,p] of this.pending)if(p.channel===socket){
            this.pending.delete(key);clearTimeout(p.timer);p.reject(failure);
          }
          if(this.peer===socket){run.admission?.abort(failure);run.reject(failure);}
        },process.platform==='win32'?env.USERPROFILE:env.HOME);
        if(peer){this.peer=peer;signal.throwIfAborted();break;}
        if(!waiting){
          waiting=true;
          update('inProgress','正在等待原会话。启用原生会话共享后，Harness 可以保持打开；未启用时将在写锁释放后自动发送。');
        }
        await delay(interval,undefined,{signal});
        interval=Math.min(interval*2,5000);
      }
    }catch(error){
      if(waiting)update(run.cancelled?'interrupted':'failed',run.cancelled?'已停止等待。':'等待会话写入权时中断。');
      signal.throwIfAborted();
      throw error;
    }
    if(waiting)update('completed','原会话已就绪。');
  }
  async run(id,prompt,emit,options={}){
    if(this.running.has(id))throw Error('DSH 会话正在运行');
    let resolve,reject;const done=new Promise((a,b)=>{resolve=a;reject=b;});done.catch(()=>{});
    const requestId=options.commandId||randomUUID();
    const run={emit,options,resolve,reject,requestId,completion:new DshRunCompletion(requestId),seen:new Set(),stream:new DshStream(),relay:new DshStreamRelay(emit),usage:new DshUsage(options.model)};this.running.set(id,run);
    try{
      if(this.sessionWriter){
        run.admission=new AbortController();
        await this.acquireWriter(id,run);
        run.admission.signal.throwIfAborted();
      }
      const [provider,...parts]=(options.model||'').split('::');
      const effort=options.effort||(this.provider==='wanwu'&&parts.length?(await this.models()).find(m=>m.id===options.model)?.defaultEffort:undefined);
      await this.rpc('configure',{sessionId:id,access:options.access,mode:options.mode,...(parts.length?{model:{provider,model:parts.join('::'),...(effort?{reasoningEffort:effort}:{})}}:{})});
      if(!this.peer&&options.fresh&&options.initialTitle){
        run.admission?.signal.throwIfAborted();
        const title=options.initialTitle.replace(/\s+/g,' ').trim().slice(0,160);
        if(title)await this.rpc('rename',{sessionId:id,title});
      }
      run.admission?.signal.throwIfAborted();
      run.admission=null;
      run.submission=this.rpc('prompt',{sessionId:id,requestId,mode:'queue',content:this.content(prompt,options.images),clientTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
      await run.submission;run.accepted=true;options.onSteerReady?.();
      run.timer=setInterval(()=>void this.checkRun(id,run),3000);run.timer.unref?.();
      void this.checkRun(id,run);
      return await done;
    }finally{
      clearInterval(run.timer);
      const peer=this.peer;this.peer=null;peer?.end();
      try{if(this.sessionWriter)await this.releaseWriter();else if(this.child)void this.rpc('unwatch',{sessionId:id}).catch(()=>{});}
      finally{run.relay.close();this.running.delete(id);}
    }
  }
  canSteer(id) { const run=this.running.get(id);return !!run?.accepted&&!run.settled; }
  async steer(id,prompt,options={}){if(!this.running.has(id))throw Error('会话已结束');return this.rpc('prompt',{sessionId:id,requestId:options.commandId||randomUUID(),mode:'steer',content:this.content(prompt,options.images)});}
  async cancel(id){
    const run=this.running.get(id);
    if(run){
      run.cancelled=true;
      if(run.admission){
        run.admission.abort(Object.assign(Error('任务已停止 / Task stopped'),{code:'WANWU_CANCELLED'}));
        return;
      }
    }
    if(this.peer&&run?.submission&&!run.accepted){
      await run.submission;
      if(!this.peer||this.running.get(id)!==run||run.settled)return;
    }
    await this.rpc('cancel',{sessionId:id});
  }
  async releaseWriter(){
    const child=this.child;
    if(!child)return;
    await this.rpc('drain-writer');
    if(this.child!==child)return;
    // Closing the private host gracefully disposes its native write handles.
    // Wait for the OS lock to be released before another entry resumes the ID.
    this.closed=true;
    await new Promise(resolve=>{child.once('exit',resolve);child.stdin.end();});
  }
  close(){this.closed=true;this.peer?.destroy();const child=this.child;if(child){child.stdin.end();setTimeout(()=>child.kill('SIGTERM'),3000).unref();}this.fail(Error('DSH 已停止'));}
}

// The external Harness and its native UI share the same session store.
// Keep the catalog/reader warm; isolate writers so retiring one cannot
// interrupt another conversation or hold a native writer for the app lifetime.
export class ExternalDshAdapter extends DshAdapter {
  async historyPage(id,cursor=null,snapshot={}){
    const page=await super.historyPage(id,cursor,snapshot);
    if(snapshot.includeModel&&!cursor){
      const event=snapshot.events.findLast(e=>e.type==='model/selection');
      try{
        if(dshSharingSettings('status',this.home()).enabled){
          const text=this.preview?.id===id&&this.preview.text;
          if(text&&!this.sessions.has(id))page.harnessLive={id:'dsh-preview:'+id,kind:'message',role:'assistant',text,status:'inProgress',streaming:true};
          if(event?.data?.provider&&event.data.model&&Number.isSafeInteger(event.time)){
            const {provider,model,reasoningEffort}=event.data;
            page.harnessModel={localId:id,model:provider+'::'+model,effort:reasoningEffort||'',time:event.time};
          }
        }
      }catch{/* History must remain readable with a custom or unavailable profile. */}
    }
    return page;
  }
  // Wait only for an actual busy owner. An absent peer can pick up the
  // choice via the normal prompt path without starting another host.
  async selectSharedModel(id,value,effort,{current=()=>true,time=Date.now(),authorize=async()=>true}={}){
    const [provider,...parts]=value.split('::'),model=parts.join('::');
    if(!provider||!model||this.closed||!dshSharingSettings('status',this.home()).enabled||!await authorize())return false;
    const client=new DshAdapter(this.executable,this.ask,this.writerOptions);
    const env=this.environment();
    try{
      let wait=250;
      while(current()&&!this.closed){
        let busy=this.sessions.has(id);
        if(!busy)client.peer=await connectDshPeer(this.home(),id,AbortSignal.timeout(5000),msg=>void client.receive(msg),
          ()=>client.fail(Error('Harness 连接已关闭')),process.platform==='win32'?env.USERPROFILE:env.HOME,{onBusy:()=>{busy=true;}});
        if(client.peer||!busy)break;
        await delay(wait);wait=Math.min(2500,wait*2);
      }
      if(!client.peer||!current()||this.closed)return false;
      if(wait>250&&(!await authorize()||!current()||this.closed||!dshSharingSettings('status',this.home()).enabled))return false;
      await client.rpc('select-session-model',{sessionId:id,time,model:{provider,model,...(effort?{reasoningEffort:effort}:{})}});
      return true;
    }finally{client.close();}
  }
  async followPreview(id,signal,changed){
    const env=this.environment(),preview={id,text:''};
    this.preview=preview;
    let socket,connecting=false;
    const current=()=>!signal.aborted&&!this.closed&&this.preview===preview;
    const connect=async()=>{
      if(socket||connecting||!current())return;
      connecting=true;
      try{
        if(!dshSharingSettings('status',this.home()).enabled)return;
        socket=await connectDshPeer(this.home(),id,signal,message=>{
          if(!current()||typeof message.preview!=='string')return;
          preview.text=this.sessions.has(id)?'':message.preview;
          if(!this.sessions.has(id))changed(false);
        },()=>{
          socket=null;
          if(current()&&preview.text){preview.text='';changed(false);}
        },process.platform==='win32'?env.USERPROFILE:env.HOME,{observe:true});
        if(!current())socket?.destroy();
      }catch{/* Older or closed peers still have the file watcher. */}
      finally{connecting=false;}
    };
    const timer=setInterval(connect,5000).unref();
    signal.addEventListener('abort',()=>{
      clearInterval(timer);socket?.destroy();
      if(this.preview===preview)this.preview=null;
    },{once:true});
    await connect();
  }
  async followHistory(id,signal,changed,local=false){
    if(local&&!signal.aborted&&!this.closed)await this.followPreview(id,signal,changed);
    const file=await this.rpc('history-location',{sessionId:id});
    if(!file||signal.aborted||this.closed)return false;
    // A file event is only a hint. No paths, transcript data or write
    // handles cross into the renderer. Re-authorize every history read.
    const watcher=watch(file,{persistent:false,signal},event=>changed(event==='rename'));
    watcher.on('error',()=>{watcher.close();if(!signal.aborted)changed(true);});
    return true;
  }
  constructor(executable,ask,options={}){
    super(executable,ask,options);
    // Changes take effect on the next native launch. A read-only or custom
    // profile must never block normal session access.
    try{dshSharingSettings('refresh',this.home());}catch{/* Leave the existing profile intact. */}
    this.privateOverlay=true;this.writerOptions=options;this.writers=new Set();this.sessions=new Map();
  }
  async withWriter(id,operation){
    if(this.closed)throw Error('DSH 已停止');
    if(this.sessions.has(id))throw Error('DSH 会话正在运行');
    const writer=new DshAdapter(this.executable,this.ask,this.writerOptions);
    writer.sessionWriter=true;writer.privateOverlay=true;this.writers.add(writer);
    if(id)this.sessions.set(id,writer);
    try{return await operation(writer);}
    finally{
      try{if(!id)await writer.releaseWriter();}
      finally{if(id)this.sessions.delete(id);if(!writer.child)this.writers.delete(writer);}
    }
  }
  create(cwd){return this.withWriter(null,writer=>writer.create(cwd));}
  fork(id,cwd,title){
    if(this.sessions.has(id))throw Error('请先结束当前任务');
    return this.withWriter(null,writer=>writer.fork(id,cwd,title));
  }
  run(id,prompt,emit,options){return this.withWriter(id,writer=>writer.run(id,prompt,emit,options));}
  canSteer(id){return this.sessions.get(id)?.canSteer(id)??false;}
  steer(id,prompt,options){
    if(!this.canSteer(id))throw Error('会话当前无法追加消息');
    return this.sessions.get(id).steer(id,prompt,options);
  }
  async cancel(id){const writer=this.sessions.get(id);if(writer?.running.has(id)&&!writer.closed)await writer.cancel(id);}
  close(){for(const writer of this.writers)writer.close();this.writers.clear();super.close();}
}

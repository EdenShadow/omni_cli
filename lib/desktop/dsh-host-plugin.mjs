import {dshQuota} from './dsh-quota.mjs';
// Thin host plugin over DSH's public session services. fd 3 is private to
// Wanwu; stdout (including the web profile's bearer URL) is never forwarded.
import {createInterface} from 'node:readline';
import {createWriteStream} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {mergeDshModelProviders} from './dsh-model-catalog.mjs';
import {DshRunCompletion} from './dsh-run-completion.mjs';
export const name = 'wanwu-session-host';
export const inject = ['sessionController','agents','sessions','permissionPresets','agentPresets','userQuestions','llm','loader'];

// The desktop controller's selectModel also saves a profile-wide default.
// Select only for this session, serialized with image admission.
export async function selectSessionModel(ctx,agent,model,beforeSelect){
  const state=ctx.sessionController.agents;
  if(!state?.serializeImageAdmission||(!agent.model?.select&&!state.selectForNextRequest))throw Error('请更新 DeepSeek Harness 后重试模型选择');
  await state.serializeImageAdmission(agent,async()=>{
    const resolved=await ctx.llm.resolveCallConfig(model);
    const selected={provider:resolved.provider,model:resolved.model,...(resolved.reasoningEffort===undefined?{}:{reasoningEffort:resolved.reasoningEffort})};
    beforeSelect?.();
    if(agent.model?.select)agent.model.select(selected);
    else state.selectForNextRequest(agent,selected);
  });
}

export function apply(ctx) {
  const lines=createInterface({input:process.stdin});
  const output=createWriteStream(null,{fd:3,autoClose:false});
  output.on('error',()=>lines.close());
  // Harness 0.3 exposes the root context via Context.root. Older bundled
  // versions still use the named property. Only close our private host.
  serveDshHost(ctx,lines,value=>output.write(JSON.stringify(value)+'\n'),()=>{
    const root=ctx[Symbol.for('cordis.root')]??ctx.root;
    return root.fiber.dispose();
  });
}

// Keep the original prompt in the inbox for native skill discovery. At commit
// time Harness persists plugin context separately from the human bubble.
export function splitDshContext(message) {
  const {source,content}=message;
  const id=source?.rpcId, body=content?.[0]?.text;
  if(source?.kind!=='user'||!/^[a-f0-9-]{36}$/.test(id)||typeof body!=='string')return [message];
  const offset=body.lastIndexOf('\n\n<wanwu scope="'+id+'"');
  if(offset<0)return [message];
  const context=body.slice(offset+2);
  if(!/^<wanwu scope="[a-f0-9-]{36}"(?: from="[^\n]*")? \/>\n\$wanwu-skills-sync(?:\n|$)/.test(context))return [message];
  const visible=[{...content[0],text:body.slice(0,offset)},...content.slice(1)];
  return [
    {...message,source:{...source,wanwuCommand:true},content:visible},
    {id:randomUUID(),role:'user',source:{kind:'wanwu-context',form:'instructions'},content:[{type:'text',text:context}]},
  ];
}

export function serveDshHost(ctx,lines,write,disconnected,peer){
  const watched=new Set(), pending=new Map(), lifetime=new AbortController();
  const send=value=>{if(!lifetime.signal.aborted)write(value);};
  const watching=id=>watched.has(id)&&(!peer||peer.ownsTurn());
  const request=(method,req)=>new Promise((resolve,reject)=>{
    const id=randomUUID(), signal=req.signal;
    if(signal?.aborted)return reject(Error('Cancelled'));
    const abort=()=>{pending.delete(id);send({method:'approval-cancel',params:{id}});reject(Error('Cancelled'));};
    pending.set(id,{resolve,reject,signal,abort,method});signal?.addEventListener('abort',abort,{once:true});
    send({method,params:{id,sessionId:req.agent?.id,toolName:req.toolName,reason:req.displayReason?.zh||req.reason,questions:req.questions}});
  });
  const submissions=new Map();
  async function submit(p){
    if(process.env.WANWU_AI_RUNTIME_PROVIDER!=='wanwu'&&p.content?.[0]?.text?.includes?.('\n$wanwu-skills-sync'))
      submissions.set(p.requestId,p.sessionId);
    try{return await (peer||ctx.sessionController).prompt(p,lifetime.signal);}
    catch(error){submissions.delete(p.requestId);throw error;}
  }
  ctx.on('agent/pre-step',async({agent},next)=>{
    const decision=await next();
    if(!submissions.size||decision.kind!=='enter')return decision;
    const messages=decision.messages.flatMap(message=>{
      const id=message.source?.rpcId;
      if(!id||submissions.get(id)!==agent.id)return [message];
      submissions.delete(id);
      return splitDshContext(message);
    });
    return {...decision,messages};
  },{prepend:true});
  ctx.on('approval/request',async(req,next)=>watching(req.agent?.id)?(await request('permission',req)===true?'allowed-once':'rejected'):next(),{prepend:true});
  ctx.on('user-questions/request',async(req,next)=>{
    if(!watching(req.agent?.id))return next();
    const claim=new AbortController();
    if(req.wait?.timed&&ctx.userQuestions)void(async()=>{try{for await(const _ of ctx.userQuestions.attachWait(req.agent,req.wait.callId,claim.signal)){} }catch{}})();
    try{return await request('question',req);}finally{claim.abort();}
  },{prepend:true});
  ctx.on('session/event',(session,event)=>{if(watched.has(session.id)&&(!peer||peer.observe(event)))send({method:'event',params:{sessionId:session.id,event}});});
  ctx.on('agent/status',({agent,status})=>{if(watched.has(agent.id))send({method:'status',params:{sessionId:agent.id,status}});});
  ctx.on('agent/assistant-stream',({agent,frame})=>{if(watching(agent.id))send({method:'stream',params:{sessionId:agent.id,frame}});});
  const controller=ctx.sessionController;
  function modelCatalog(){
    // Desktop and standalone Harness can expose different service layouts.
    if(typeof controller.modelCatalog==='function')return controller.modelCatalog();
    const models=ctx.get('modelController');
    if(typeof models?.catalog==='function')return models.catalog();
    throw Error('当前 DeepSeek Harness 无法读取模型列表');
  }
  let modelUpdates=Promise.resolve();
  function withModels(profiles,operation){
    const task=modelUpdates.then(async()=>{
      const refresh=async()=>{
        if(!profiles)return;
        const entry=[...ctx.loader.entries()].find(entry=>entry.options.id==='llm-pi-ai'&&entry.fiber);
        // 0.2.2 separates raw options from the active volatile provider references.
        const active=entry?.fiber.effectiveConfig??entry?.fiber.config;
        const current=active?.providers?.get?.();
        if(!current){
          // External profiles enrich the native catalog. The managed runtime
          // requires its account-scoped routes and must still fail explicitly.
          if(profiles.some(profile=>profile.source==='quikwin-live'&&Object.keys(profile.providers||{}).length))throw Error('当前 DeepSeek 版本不支持刷新万物模型，请更新万物 Runtime');
          return;
        }
        const original=entry.options,config=original.config||{};
        // Update volatile runtime references only. Keep the raw profile options
        // intact so later DSH settings writes cannot persist imported secrets.
        entry.options={...original,config:{...config,providers:current}};
        try{await entry.update({config:{...config,providers:mergeDshModelProviders(config.providers,profiles)}});}
        finally{entry.options=original;}
      };
      await refresh();return operation(refresh);
    });
    modelUpdates=task.catch(()=>{});return task;
  }
  async function call(method,p={}){
    if(peer){
      peer.check(method,p);
      if(method==='select-session-model')return peer.selectModel(p.model,lifetime.signal,p.time);
      if(method==='configure'){peer.configure(p);watched.add(p.sessionId);return {};}
      if(method==='prompt')return submit(p);
      if(method==='cancel')return peer.cancel();
    }
    switch(method){
      case 'ping': return {protocol:1};
      case 'drain-writer': {
        // This host is private to one write operation. A turn/end can precede
        // a child settlement, a queued prompt, or a background shell job.
        for (;;) {
          const agents=ctx.agents.list();
          const seq=agents.map(agent=>agent.session.seq);
          for(const agent of agents){
            await agent.whenIdle();
            await ctx.get('subagents')?.waitForTreeWork?.(agent);
          }
          const activity=await Promise.all(agents.map(agent=>ctx.waterfall(
            'workspace/session-activity',{sessionId:agent.id},async()=>[]
          )));
          if(!pending.size && activity.every(items=>!items.length) &&
              ctx.agents.list().length===agents.length && agents.every((agent,i)=>
                ctx.agents.get(agent.id)===agent && agent.status==='idle' &&
                !agent.inbox.hasPending && agent.session.seq===seq[i])){
            await Promise.all(agents.map(agent=>ctx.sessions.flush(agent.session)));
            if(!pending.size && agents.every((agent,i)=>agent.status==='idle' && !agent.inbox.hasPending && agent.session.seq===seq[i]))return {};
          }
          await delay(300,undefined,{signal:lifetime.signal});
        }
      }
      case 'list': return controller.list({},lifetime.signal);
      case 'history-location': {
        // Resolve the current generation through Harness itself. Older stores
        // may not expose a location, in which case the UI keeps polling.
        const entry=await ctx.get('sessionPersistence')?.stat?.(p.sessionId,{signal:lifetime.signal});
        return entry?.location?.kind==='jsonl'?entry.location.path:null;
      }
      case 'inspect': {
        if(controller.inspect)return controller.inspect(p.sessionId,lifetime.signal);
        // Newer Harness versions expose the passive session read separately.
        const query=ctx.get('sessionQuery');
        if(!query)throw Error('当前 DeepSeek Harness 无法读取会话历史');
        const observation=await query.observeSession(p.sessionId,{signal:lifetime.signal,projectionMode:'none'});
        try{
          if(observation.header.cwd===undefined||observation.header.origin==='subagent')throw Error('无法读取此会话');
          return {meta:observation.header,events:[...observation.events]};
        }finally{observation[Symbol.dispose]();}
      }
      case 'run-state': {
        const agent=ctx.agents.get(p.sessionId);
        if(!agent)return {};
        const events=agent.session.snapshotEvents(),completion=new DshRunCompletion(p.requestId);
        for(const event of events)completion.accept(event);
        if(!completion.reason)return {};
        return {reason:completion.reason,events:events.filter(event=>event.data?.turn===completion.turn&&['assistant/message','assistant/attempt','tool/call','tool/result'].includes(event.type))};
      }
      case 'page': return controller.page(p,lifetime.signal);
      case 'quota': {
        const provider=await withModels(p.modelProfiles,async()=>{
          const catalog=await modelCatalog();
          if(!p.model)return catalog.default?.provider;
          return catalog.groups.find(g=>g.models.some(m=>g.id+'::'+m.id===p.model))?.id;
        });
        return provider?dshQuota(ctx,provider):[];
      }
      case 'models': return withModels(p.modelProfiles,modelCatalog);
      case 'create': return controller.create(p);
      case 'fork': return controller.fork(p);
      case 'rename': return controller.rename(p);
      case 'watch': watched.add(p.sessionId);return {};
      case 'unwatch': watched.delete(p.sessionId);return {};
      case 'acquire-writer': {
        const found=await controller.resolveAgent(p.sessionId);
        if(found.error)throw found.error;
        return {};
      }
      case 'configure': return withModels(p.modelProfiles,async()=>{
        const found=await controller.resolveAgent(p.sessionId);if(found.error)throw found.error;const agent=found.agent;
        watched.add(p.sessionId);
        // Permission, planning and imported model choices are session-scoped.
        ctx.permissionPresets.set(agent.session,p.access==='full'?'danger-full-access':'workspace-write');
        const plan=ctx.agentPresets?.serviceFor(agent,'planMode')||ctx.get('planMode');
        if(!plan&&p.mode==='plan')throw Error('DSH plan mode is unavailable');
        plan?.set(agent,p.mode==='plan');
        if(p.model){
          if(p.modelProfiles){
            // Use the controller's session selection/admission services without
            // saveSelection: an imported route must not become the standalone
            // web profile's default, where that route does not exist.
            await selectSessionModel(ctx,agent,p.model);
          }else await controller.selectModel({sessionId:p.sessionId,...p.model});
        }
        return {};
      });
      case 'prompt': watched.add(p.sessionId);return submit(p);
      case 'cancel': return controller.cancel(p);
      case 'answer': {
        const ask=pending.get(p.id);if(!ask)return {expired:true};pending.delete(p.id);ask.signal?.removeEventListener('abort',ask.abort);
        if(p.answer===false&&ask.method==='question')ask.reject(Error('User cancelled'));else ask.resolve(p.answer);return {};
      }
      default: throw Error('Unknown Wanwu DSH operation');
    }
  }
  lines.on('line',line=>{
    let message;try{message=JSON.parse(line);}catch{return;}
    if(!message||typeof message.id!=='string'||typeof message.method!=='string')return;
    void call(message.method,message.params).then(result=>send({id:message.id,result}),error=>send({id:message.id,error:{message:String(error?.message||error),code:error?.code}}));
  });
  lines.once('close',()=>{lifetime.abort();void disconnected();});
  ctx.effect(()=>()=>{lifetime.abort();lines.close();for(const ask of pending.values()){ask.signal?.removeEventListener('abort',ask.abort);ask.reject(Error('Runtime stopped'));}pending.clear();});
  if(!peer)send({method:'ready',params:{protocol:1}});
}

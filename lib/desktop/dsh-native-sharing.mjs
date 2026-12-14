// Opt-in Cordis plugin for the native Harness profile. Only the host already
// running an ordinary session can offer it. Keep native permissions intact.
import path from 'node:path';
import {homedir} from 'node:os';
import {listenDshPeer} from './dsh-peer.mjs';
import {serveDshHost,inject,selectSessionModel} from './dsh-host-plugin.mjs';
import {DshRunCompletion} from './dsh-run-completion.mjs';
export {inject};
export const name='wanwu-native-session-sharing';

class NativeTurn {
  constructor(ctx,agent){
    this.ctx=ctx;
    this.agent=agent;
  }
  ownsTurn(){
    const state=this.completion;
    return !!state&&!state.reason&&state.turn!==undefined&&state.turn===state.currentTurn&&this.ctx.agents.get(this.agent.id)===this.agent;
  }
  observe(event){
    const state=this.completion;
    if(!state||state.reason)return false;
    state.accept(event);
    // The adapter needs the turn boundary to correlate a user message even
    // on Harness versions that omit turn from the message itself.
    if(event.type==='turn/start')return true;
    if(event.type==='agent/inbox/spliced')return false;
    if(event.type==='user/message')return state.matches(event.data);
    return state.turn!==undefined&&state.currentTurn===state.turn&&(event.data?.turn===undefined||event.data.turn===state.turn);
  }
  check(method,p){
    if(method==='answer')return; // the pending map belongs to this connection
    if(this.ctx.agents.get(this.agent.id)!==this.agent||p.sessionId!==this.agent.id||
      !['configure','prompt','cancel','run-state','select-session-model'].includes(method))throw Error('Harness 会话已变更');
    if(method==='run-state'&&p.requestId!==this.completion?.requestId)throw Error('Harness 请求已变更');
  }
  async selectModel(model,signal,time){
    const ready=()=>{
      signal.throwIfAborted();
      if(this.ctx.agents.get(this.agent.id)!==this.agent||this.agent.status!=='idle'||this.agent.inbox.hasPending)
        throw Error('Harness 会话正在运行，请稍后重试。');
      if(time&&this.agent.session.snapshotEvents().findLast(e=>e.type==='model/selection')?.time>time)
        throw Error('Harness 已选择更新的会话模型');
    };
    ready();
    const current=this.agent.model.current()??this.ctx.get('agentDefaultModel')?.currentSelection();
    if(!current||['provider','model','reasoningEffort'].some(k=>model[k]!==undefined&&model[k]!==current[k])){
      await selectSessionModel(this.ctx,this.agent,model,ready);
    }
    return {};
  }
  configure(options){
    const {agent,ctx}=this;
    const requested=options.access==='full'?'danger-full-access':'workspace-write';
    if(ctx.permissionPresets.current(agent.session)!==requested)throw Error('请将万物与 Harness 的会话权限设为一致后重试。');
    const plan=ctx.agentPresets?.serviceFor(agent,'planMode')||ctx.get('planMode');
    const state=plan?.get(agent);
    if(Boolean(state?.pending??state?.active)!==(options.mode==='plan'))throw Error('请将万物与 Harness 的计划模式设为一致后重试。');
    this.options=options;
  }
  async prompt(p,signal){
    if(!this.options||!p.requestId)throw Error('Harness 会话尚未就绪');
    if(p.mode==='steer'){
      if(!this.ownsTurn())throw Error('会话当前无法追加消息');
    }else{
      if(p.mode!=='queue'||this.completion)throw Error('本次请求已经提交');
      const options=this.options;
      this.configure(options);
      this.completion=new DshRunCompletion(p.requestId);
      if(options.model){
        await this.selectModel(options.model,signal);
        signal.throwIfAborted();
        this.check('prompt',p);
        this.configure(options);
      }
    }
    return this.ctx.sessionController.prompt(p,signal);
  }
  cancel(){
    const {agent,completion}=this;
    if(!completion||completion.reason)return {};
    if(this.ownsTurn())return this.ctx.sessionController.cancel({sessionId:agent.id});
    const queued=agent.inbox.nextTurn.find(m=>completion.matches(m));
    if(queued)return this.ctx.sessionController.updateQueue({sessionId:agent.id,itemId:queued.id,action:{kind:'remove'}});
    return {};
  }
}

export function apply(ctx){
  const active=new Set();
  // A passive viewer never claims the writer, handles approvals or accepts
  // RPC commands. Keep only temporary answer text, never reasoning or tools.
  const viewers=new Map();
  ctx.on('agent/assistant-stream',({agent,frame})=>{
    if(agent.session.header?.origin==='subagent'||agent.session.header?.parentSessionId)return;
    let view=viewers.get(agent.id);
    if(frame.type==='start'){
      // A viewer may join or regain focus halfway through an answer.
      if(!view){view={listeners:new Set()};viewers.set(agent.id,view);}
      view.attempt=frame.attemptId;view.text='';return;
    }
    if(!view||frame.type!=='chunk'||frame.attemptId!==view.attempt||frame.chunk?.type!=='text-delta'||view.text.length>=256*1024)return;
    view.text+=frame.chunk.text.slice(0,256*1024-view.text.length);
    if(!view.listeners.size)return;
    view.timer??=setTimeout(()=>{
      view.timer=null;
      for(const send of view.listeners)send({preview:view.text});
    },250);
  });
  const reset=id=>{
    const view=viewers.get(id);
    if(!view)return;
    clearTimeout(view.timer);view.timer=null;view.attempt=null;view.text='';
    if(!view.listeners.size)viewers.delete(id);
    else for(const send of view.listeners)send({preview:''});
  };
  ctx.on('agent/status',({agent,status})=>{if(status==='idle')reset(agent.id);});
  ctx.on('session/event',(session,event)=>{
    if(['turn/start','turn/end','assistant/message','assistant/attempt','user/message'].includes(event.type))reset(session.id);
    if(event.type==='model/selection'){
      const view=viewers.get(session.id);
      if(view)for(const send of view.listeners)send({preview:view.text});
    }
  });
  const home=process.env.DSH_HOME||path.join(homedir(),'.dsh');
  const stop=listenDshPeer(home,async(id,lines,send,disconnect,observe)=>{
    const agent=ctx.agents.get(id);
    if(observe){
      const view=viewers.get(id)??{listeners:new Set(),text:''};
      viewers.set(id,view);view.listeners.add(send);
      setImmediate(()=>{if(view.text&&view.listeners.has(send))send({preview:view.text});});
      lines.once('line',disconnect);
      lines.once('close',()=>{
        view.listeners.delete(send);
        if(!view.listeners.size&&!view.attempt)reset(id);
      });
      return true;
    }
    if(!agent||agent.session.header?.origin==='subagent'||agent.session.header?.parentSessionId)return false;
    if(agent.status!=='idle'||agent.inbox.hasPending||active.has(id))return 'busy';
    active.add(id);
    // A separate Cordis fiber owns the listeners and approval routing of each
    // connection. Disconnecting never disposes the user's native host or agent.
    let fiber,closed=false;
    const release=()=>{
      if(closed)return false;
      closed=true;
      active.delete(id);
      disconnect();
      return true;
    };
    const dispose=()=>{if(release())fiber?.dispose();};
    lines.once('close',dispose);
    try{
      fiber=ctx.plugin(function sharingConnection(scope){
        scope.effect(()=>()=>{release();});
        serveDshHost(scope,lines,send,dispose,new NativeTurn(scope,agent));
      });
      await fiber.await();
      if(closed||lines.closed){dispose();return false;}
      return true;
    }catch(error){dispose();throw error;}
  });
  ctx.effect(()=>stop);
}

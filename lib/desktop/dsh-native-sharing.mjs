// Opt-in Cordis plugin for the native Harness profile. Only the host already
// running an ordinary session can offer it. Keep native permissions and model
// selections intact, including choices made by a user in the native window.
import path from 'node:path';
import {homedir} from 'node:os';
import {listenDshPeer} from './dsh-peer.mjs';
import {serveDshHost,inject} from './dsh-host-plugin.mjs';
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
      !['configure','prompt','cancel','run-state'].includes(method))throw Error('Harness 会话已变更');
    if(method==='run-state'&&p.requestId!==this.completion?.requestId)throw Error('Harness 请求已变更');
  }
  configure(options){
    const {agent,ctx}=this;
    const requested=options.access==='full'?'danger-full-access':'workspace-write';
    if(ctx.permissionPresets.current(agent.session)!==requested)throw Error('请将万物与 Harness 的会话权限设为一致后重试。');
    const plan=ctx.agentPresets?.serviceFor(agent,'planMode')||ctx.get('planMode');
    const state=plan?.get(agent);
    if(Boolean(state?.pending??state?.active)!==(options.mode==='plan'))throw Error('请将万物与 Harness 的计划模式设为一致后重试。');
    if(options.model){
      const selected=agent.model.current()??ctx.get('agentDefaultModel')?.currentSelection();
      if(!selected||['provider','model','reasoningEffort'].some(k=>options.model[k]!==undefined&&options.model[k]!==selected[k])){
        throw Error('请在万物选择会话默认模型，或在 Harness 选择相同的模型和推理强度。');
      }
    }
    this.options=options;
  }
  async prompt(p,signal){
    if(!this.options||!p.requestId)throw Error('Harness 会话尚未就绪');
    if(p.mode==='steer'){
      if(!this.ownsTurn())throw Error('会话当前无法追加消息');
    }else{
      if(p.mode!=='queue'||this.completion)throw Error('本次请求已经提交');
      this.configure(this.options);
      this.completion=new DshRunCompletion(p.requestId);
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
  const home=process.env.DSH_HOME||path.join(homedir(),'.dsh');
  const stop=listenDshPeer(home,async(id,lines,send,disconnect)=>{
    const agent=ctx.agents.get(id);
    if(!agent||agent.session.header?.origin==='subagent'||agent.session.header?.parentSessionId||
        agent.status!=='idle'||agent.inbox.hasPending||active.has(id))return false;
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

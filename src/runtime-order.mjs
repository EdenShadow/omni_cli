import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {groupChatState} from '../lib/desktop/group-chat.mjs';
import {botProviderOrder} from '../lib/desktop/bot-provider-order.mjs';

import {DEFAULT_BOT_PROVIDER_ORDER} from '../lib/shared/bot-provider-order.mjs';
import {supportsBackgroundTasks} from '../lib/shared/providers.mjs';

export const DEFAULT_RUNTIME_ORDER=Object.freeze(DEFAULT_BOT_PROVIDER_ORDER.filter(supportsBackgroundTasks));
export const runtimeOrderHelp=`omni runtimes order                              Show @Bot runtime priority
omni runtimes order set claude codex dsh cursor  Set priority (comma-separated IDs also work)
omni runtimes order reset                        Restore the default: Codex > Claude Code > Cursor > DeepSeek Harness

Include codex, claude, cursor and dsh exactly once. Only bound runtimes can receive tasks.
Changes take effect with the next device status report. Active tasks keep their runtime.
`;
export function validateRuntimeOrder(order){
  // Preferences written by 0.3.28 cover three providers. Preserve their priority.
  if(Array.isArray(order) && order.length===3 && !order.includes('cursor')) order=[...order,'cursor'];
  if(!Array.isArray(order)||order.length!==DEFAULT_RUNTIME_ORDER.length||new Set(order).size!==order.length||order.some(p=>!DEFAULT_RUNTIME_ORDER.includes(p)))
    throw Error('Include codex, claude, dsh and cursor exactly once');
  return [...order];
}
function preferenceFile(state){
  const {store,directory}=state;
  // Separate atomic file: commands may run beside the daemon without overwriting
  // its credentials, task outbox or other in-memory state.
  const key=createHash('sha256').update(JSON.stringify([store.endpoint||'',store.userId||'',store.installation||''])).digest('hex');
  return path.join(directory,`runtime-order-${key}.json`);
}
export function readRuntimeOrder(state){
  const file=preferenceFile(state);
  try{
    if(!fs.lstatSync(file).isFile())throw Error('Runtime order must be a regular file');
    return validateRuntimeOrder(JSON.parse(fs.readFileSync(file,'utf8')));
  }catch(error){
    if(error.code==='ENOENT')return botProviderOrder(state.store).filter(p=>DEFAULT_RUNTIME_ORDER.includes(p));
    throw error;
  }
}
export function writeRuntimeOrder(state,order){
  order=validateRuntimeOrder(order);
  const file=preferenceFile(state),temp=file+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(temp,JSON.stringify(order)+'\n',{flag:'wx',mode:0o600});fs.renameSync(temp,file);}
  finally{fs.rmSync(temp,{force:true});}
  return order;
}
export function runtimeOrderCommand(state,args){
  if(!state.store.token||!state.store.userId)throw Error('Sign in first with omni login');
  let order;
  if(!args.length)order=readRuntimeOrder(state);
  else if(args[0]==='reset'&&args.length===1)order=writeRuntimeOrder(state,DEFAULT_RUNTIME_ORDER);
  else if(args[0]==='set')order=writeRuntimeOrder(state,args.slice(1).flatMap(s=>s.split(',')).map(s=>s.trim()));
  else throw Error(runtimeOrderHelp);
  return {order,boundOrder:order.filter(p=>state.store.device?.runtimes?.includes(p)),appliesTo:'@Bot on this CLI device',activation:'Next device status report; active conversations keep their runtime'};
}
export function installRuntimeOrderReporting(bridge,state){
  let order=botProviderOrder(state.store).filter(p=>DEFAULT_RUNTIME_ORDER.includes(p)),failed=false;
  bridge.reportGroupChat=()=>{
    if(bridge.ws?.readyState!==1)return;
    try{order=readRuntimeOrder(state);failed=false;}
    catch{
      // A damaged preference must not terminate the device or interrupt tasks.
      if(!failed)console.error('Invalid runtime order. Keeping the last order. Run omni runtimes order reset to restore the default.');
      failed=true;
    }
    bridge.ws.send(JSON.stringify({type:'group-chat-state',...groupChatState(bridge),botProviderOrder:[...order,'wanwu']}));
  };
}

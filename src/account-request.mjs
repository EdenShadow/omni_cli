import fs from 'node:fs';
import path from 'node:path';
import {createRequest} from './api.mjs';
// Metadata/chat commands can coexist with the device daemon without writing
// its state. Refuse continued access after local logout/account replacement.
export function accountRequest(state,signal){
  if(!state.store.token||!state.store.userId)throw Error('Sign in first using the login command');
  const raw=createRequest(state.store,fetch,{signal});
  return async(...args)=>{
    signal?.throwIfAborted();
    const file=path.join(state.directory,'state.json');
    if(fs.lstatSync(file).isSymbolicLink())throw Error('State file must not be a link');
    const current=JSON.parse(fs.readFileSync(file,'utf8'));
    if(current.token!==state.store.token||current.userId!==state.store.userId||current.endpoint!==state.store.endpoint)throw Error('Login changed; restart the command');
    return raw(...args);
  };
}

// The headless daemon has no renderer polling the project. A device heartbeat
// alone cannot extend the user session needed for later binding recovery.
export function startAccountRenewal(state,bridge,warn=console.error){
  const controller=new AbortController();
  const request=accountRequest(state,controller.signal);
  let pending=false, rejected=false;
  const timer=setInterval(async()=>{
    if(rejected||pending||bridge.stopped||!bridge.started||bridge.ws?.readyState!==1)return;
    pending=true;
    try{
      await request('/api/me');
    }catch(error){
      if(!controller.signal.aborted&&[401,403,423].includes(error.status)){
        rejected=true;
        warn('Omni account session unavailable. Sign in again with omni login before restarting the device.');
      }
      // A temporary outage can wait until the next check. Leave running jobs alone.
    }finally{pending=false;}
  },60*60*1000);
  return ()=>{clearInterval(timer);controller.abort();};
}

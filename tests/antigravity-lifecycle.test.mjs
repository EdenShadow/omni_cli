import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {AntigravityAdapter,createTurnWatchdog} from '../lib/desktop/antigravity-adapter.mjs';

test('only runtime progress extends idle time, nested approvals pause it, and the deadline stays fixed', t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const failures=[];
  const start=()=>createTurnWatchdog(reason=>failures.push(reason));
  let watch=start();
  t.mock.timers.tick(125000);
  watch.activity();
  t.mock.timers.tick(179999);
  assert.deepEqual(failures,[]);
  t.mock.timers.tick(1);
  assert.deepEqual(failures,['WANWU_AGY_IDLE_TIMEOUT']);
  watch=start();
  watch.beginApproval();
  watch.beginApproval();
  t.mock.timers.tick(185000);
  watch.endApproval();
  t.mock.timers.tick(185000);
  watch.endApproval();
  t.mock.timers.tick(179999);
  assert.equal(failures.length,1);
  watch.activity();
  for(let i=0;i<4;i++){t.mock.timers.tick(100000);watch.activity();}
  assert.deepEqual(failures,['WANWU_AGY_IDLE_TIMEOUT','WANWU_AGY_TURN_TIMEOUT']);
  watch=start();watch.stop();
  t.mock.timers.tick(900000);
  assert.equal(failures.length,2);
});

test('a pending Wanwu question keeps a silent native tool alive until it receives the answer', t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let waiting=true, reason;
  const watch=createTurnWatchdog(value=>{reason=value;},{hasPendingInput:()=>waiting});
  t.mock.timers.tick(180000);
  assert.equal(reason,undefined);
  waiting=false;
  watch.activity();
  t.mock.timers.tick(180000);
  assert.equal(reason,'WANWU_AGY_IDLE_TIMEOUT');
});

const diagnostic='agent executor error: expected pending tool step at index 129, got status CORTEX_STEP_STATUS_CANCELED';
test('stdio turns reuse one process per scope, answer batched permission IDs independently and discard broken sessions', {skip:process.platform==='win32',timeout:15000}, async t=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'omni-agy-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const binary=path.join(cwd,'agy');
  await writeFile(binary,`#!/usr/bin/env node
const lines=require('node:readline').createInterface({input:process.stdin});
const send=obj=>console.log(JSON.stringify(obj)), reply=(id,result)=>send({jsonrpc:'2.0',id,result});
let pending;
lines.on('line',line=>{
 const m=JSON.parse(line);
 if(Array.isArray(m)){
   const content=JSON.stringify(m.map(r=>[r.id,r.result.outcome.optionId||r.result.outcome.outcome]));
   send({method:'session/update',params:{sessionId:'one',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:content}}}});
   return reply(pending,{stopReason:'end_turn'});
 }
 if(m.method==='initialize')return reply(m.id,{protocolVersion:1});
 if(m.method==='session/load')return reply(m.id,{modes:{currentModeId:'default',availableModes:[{id:'plan'}]}});
 if(m.method==='session/set_mode')return reply(m.id,{});
 if(m.method==='session/cancel')return reply(pending,{stopReason:'cancelled'});
 if(m.method!=='session/prompt')return;
 pending=m.id;
 const text=m.params.prompt[0].text;
 if(text==='hang')return;
 if(text==='exit')return process.exit(19);
 if(text==='batch'){
  return send(['read','edit','execute','search'].map((kind,i)=>({jsonrpc:'2.0',id:i+10,method:'session/request_permission',params:{
   sessionId:i===3?'unrelated':'one',toolCall:{kind,title:kind},options:[
    {kind:'reject_once',optionId:'deny'},{kind:'allow_once',optionId:'allow'},{kind:'allow_always',optionId:'persistent'}]}})));
 }
 if(text==='rpc-error')return send({id:m.id,error:{code:-32000,message:${JSON.stringify(diagnostic)}}});
 const message=text==='native-error'?${JSON.stringify(diagnostic)}:String(process.pid);
 send({method:'session/update',params:{sessionId:'one',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:message}}}});
 reply(m.id,{stopReason:'end_turn'});
});`,{mode:0o700});
  const adapter=new AntigravityAdapter(binary,({detail})=>{
    if(detail==='edit')throw Error('Approval unavailable');
    return detail==='read';
  });
  t.after(()=>adapter.close());
  const options={cwd,sessionId:'shared',projectId:'project',requesterId:'owner',access:'workspace'};
  async function run(prompt,extra={}){
    const rows=[];
    await adapter.run('one',prompt,row=>rows.push(row),{...options,...extra});
    return rows.at(-1)?.text;
  }
  const pid=await run('pid');
  assert.equal(await run('pid'),pid);
  assert.deepEqual(JSON.parse(await run('batch')),[[10,'allow'],[11,'cancelled'],[12,'deny'],[13,'cancelled']]);
  assert.deepEqual(JSON.parse(await run('batch',{access:'full'})),[[10,'allow'],[11,'allow'],[12,'allow'],[13,'cancelled']]);
  assert.deepEqual(JSON.parse(await run('batch',{mode:'plan',access:'full'})),[[10,'allow'],[11,'deny'],[12,'deny'],[13,'cancelled']]);
  assert.notEqual(await run('pid',{requesterId:'teammate'}),pid);
  await assert.rejects(run('native-error'),/CORTEX_STEP_STATUS_CANCELED/);
  assert.equal(adapter.idleClients.size,0);
  await assert.rejects(run('rpc-error'),/CORTEX_STEP_STATUS_CANCELED/);
  await assert.rejects(run('exit'),/WANWU_AGY_PROCESS_EXITED 19/);
  adapter.startWatchdog=onTimeout=>createTurnWatchdog(onTimeout,{idleMs:25,limitMs:5000});
  await assert.rejects(run('hang'),/WANWU_AGY_IDLE_TIMEOUT/);
  assert.equal(adapter.connections.size,0);
  assert.ok(await run('pid'));
});

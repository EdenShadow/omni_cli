import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {AntigravityAdapter} from '../lib/desktop/antigravity-adapter.mjs';
import {CursorAdapter} from '../lib/desktop/cursor-adapter.mjs';

for (const Adapter of [AntigravityAdapter, CursorAdapter]) test(`${Adapter.name} can finish a long turn including a silent tool`, async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const adapter = new Adapter('unused');
  const rows = [];
  const send = t.mock.fn();
  t.mock.method(adapter, 'withClient', (_cwd, execute, receive) => {
    const update = payload => receive('session/update', {sessionId:'one', update:payload});
    return execute({send, async rpc(method) {
      if (method === 'session/load' || method === 'session/set_mode') return {};
      assert.equal(method, 'session/prompt');
      t.mock.timers.tick(16 * 60_000);
      assert.deepEqual(rows, []);
      assert.equal(send.mock.callCount(), 0);
      await update({sessionUpdate:'tool_call', toolCallId:'draw', title:'Draw', status:'in_progress'});
      t.mock.timers.tick(60 * 60_000);
      assert.deepEqual(rows.map(row => row.label), ['Draw']);
      assert.equal(send.mock.callCount(), 0);
      await update({sessionUpdate:'tool_call_update', toolCallId:'draw', status:'completed'});
      await update({sessionUpdate:'agent_message_chunk', content:{type:'text', text:'Done'}});
      return {stopReason:'end_turn'};
    }});
  });
  const result = await adapter.run('one', 'draw', row => rows.push(row), {cwd:tmpdir()});
  assert.equal(result.cancelled, false);
  assert.equal(rows.at(-1).text, 'Done');
  t.mock.timers.tick(15 * 60_000);
  assert.equal(send.mock.callCount(), 0);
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
  t.mock.timers.enable({apis:['setTimeout']});
  const stopped = await adapter.run('one','hang',()=>{},{
    ...options,
    onSteerReady() {
      t.mock.timers.tick(90 * 60_000);
      adapter.cancel('one');
    },
  });
  assert.equal(stopped.cancelled,true);
  assert.equal(adapter.connections.size,0);
  assert.ok(await run('pid'));
});

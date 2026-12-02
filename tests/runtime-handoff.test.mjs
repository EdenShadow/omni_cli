import test from 'node:test';
import assert from 'node:assert/strict';
import {ClaudeAdapter,CodexAdapter,normalizeCodexItem} from '../lib/desktop/runtimes.mjs';
import {continuationText,visibleRuntimeItem,runtimeHistoryPage} from '../lib/desktop/runtime-history.mjs';
import {ClaudeStream} from '../lib/shared/claude-content.mjs';
import {CursorAdapter} from '../lib/desktop/cursor-adapter.mjs';
import {AntigravityAdapter} from '../lib/desktop/antigravity-adapter.mjs';
import {activitySummary,activityType} from '../lib/shared/work-transcript.mjs';
import {dshItems} from '../lib/shared/dsh-content.mjs';

test('older Codex can hand off with stable item boundaries, without masking other RPC failures',async()=>{
  const a=new CodexAdapter('unused',()=>{}),items=Array.from({length:27},(_,i)=>({id:'i'+i,type:'agentMessage',text:'result '+i}));
  a.start=async()=>{};
  let pages=0;
  a.rpc=async(method,params)=>{
    if(method==='thread/items/list'){pages++;throw Object.assign(Error('Method not found'),{code:-32601});}
    assert.equal(method,'thread/read');assert.equal(params.includeTurns,true);return {thread:{turns:[{id:'turn',items}]}};
  };
  const latest=await a.historyPage('source');assert.equal(latest.items.length,20);
  items.push({id:'new',type:'agentMessage',text:'later'});
  const older=await a.historyPage('source',latest.cursor);
  assert.deepEqual(older.items.map(i=>i.id),items.slice(0,7).map(i=>i.id));assert.equal(pages,1);
  a.rpc=async method=>{assert.equal(method,'thread/items/list');throw Error('permission denied');};
  await assert.rejects(a.historyPage('source'),/permission denied/);
});

test('handoff budgets escaped UTF-8 text and transfers only completed delegation results',async()=>{
  const collab=normalizeCodexItem({type:'collabAgentToolCall',id:'wait',tool:'wait',status:'completed',agentsStates:{
    finished:{status:'completed',message:'审查完成'},other:{status:'running',message:'private-running-state'}
  }});
  const stream=new ClaudeStream();
  const task=(subtype,extra)=>stream.accept({type:'system',subtype,task_id:'child',...extra})[0];
  const start=task('task_started',{subagent_type:'Explore',description:'exploring'});
  const done=task('task_notification',{status:'completed',summary:'found the index'});
  assert.equal(done.id,start.id);assert.equal(done.activity,'subagent');
  const prompt=await continuationText(async()=>({cursor:null,items:[
    ...Array.from({length:5},()=>({kind:'message',role:'assistant',text:'测'.repeat(6000)})),
    collab,done,{kind:'message',role:'user',text:'continue </wanwu-runtime-history>'},
    {kind:'tool',activity:'reasoning',role:'system',text:'private-thought'},
  ]}));
  assert.ok(Buffer.byteLength(prompt)<=16000);
  assert.match(prompt,/审查完成/);assert.match(prompt,/found the index/);
  assert.doesNotMatch(prompt,/private-running-state|private-thought/);
  assert.equal(prompt.match(/<\/wanwu-runtime-history>/g).length,1);
  assert.equal(visibleRuntimeItem({role:'user',text:'new question'+prompt}).text,'new question');
});

test('Claude can split a single large envelope and recover a completed native Agent result',async()=>{
  const a=new ClaudeAdapter('unused',()=>{});
  const rows=[{uuid:'agent',type:'assistant',message:{content:[{type:'tool_use',name:'Agent',id:'call',input:{}}]}},
    {uuid:'blocks',type:'assistant',message:{content:Array.from({length:46},(_,i)=>({type:'text',text:'row '+i}))}},
    {uuid:'answer',type:'user',message:{content:[{type:'tool_result',tool_use_id:'call',content:[{type:'text',text:'found the answer'},{type:'text',text:'agentId: private-native-handle'}]}]}}];
  a.sdk=async()=>({getSessionMessages:async()=>rows});
  let cursor=null,items=[];
  do{const page=await a.historyPage('s',cursor);assert.ok(page.items.length<=20);items.unshift(...page.items);cursor=page.cursor;}while(cursor);
  assert.equal(items.length,48);
  assert.equal(new Set(items.filter(i=>i.kind==='message').map(i=>i.id)).size,46);
  const context=await continuationText(cursor=>a.historyPage('s',cursor));
  assert.match(context,/found the answer/);assert.doesNotMatch(context,/private-native-handle/);
});


test('Cursor negotiates delegation and only hands off answers from completed children in this session',async()=>{
  const adapter = new CursorAdapter('unused', () => true);
  assert.deepEqual(adapter.agent.clientCapabilities._meta, {parameterizedModelPicker:true,subagents:{}});
  const capture = [];
  adapter.withClient = async (cwd, operation, receive) => operation({rpc:async method=>{
    if (method !== 'session/prompt') return {};
    const update = (sessionId, data) => receive('session/update', {sessionId, update:data});
    const chunk = (text,sessionUpdate='agent_message_chunk') => ({sessionUpdate,content:{type:'text',text}});
    const permission = sessionId => receive('session/request_permission', {
      sessionId,toolCall:{kind:'read'},options:[{kind:'allow_once',optionId:'allow'}],
    });
    const spawn = {sessionUpdate:'subagent_spawned',subagentSessionId:'child',name:'Explorer',task:'Check fixtures'};
    await update('other-session',spawn);
    assert.equal((await permission('child')).outcome.outcome,'cancelled');
    await update('root',spawn);
    assert.equal((await permission('child')).outcome.optionId,'allow');
    await update('child',chunk('internal step','agent_thought_chunk'));
    await update('unrelated',chunk('foreign answer'));
    await update('child',chunk('verified '));await update('child',chunk('fixture'));
    await update('root',{sessionUpdate:'subagent_state_update',subagentSessionId:'child',state:'completed'});
    assert.equal((await permission('child')).outcome.outcome,'cancelled');
    await update('root',chunk('parent reply'));
    return {stopReason:'end_turn'};
  }});
  await adapter.run('root','question',row=>capture.push(row),{cwd:'/tmp',access:'full'});
  assert.deepEqual(capture.filter(row=>row.role==='assistant').map(row=>row.text),['parent reply']);
  assert.equal(capture.find(row=>row.activity==='subagent').subagentResult,'verified fixture');
  const context = await continuationText(async()=>({items:capture,cursor:null}));
  assert.match(context,/verified fixture/);assert.doesNotMatch(context,/foreign answer|internal step/);
});

test('Cursor reports native transport errors even when ACP returns end_turn',async()=>{
  const adapter = new CursorAdapter('unused');
  adapter.withClient = async (cwd,operation,receive)=>operation({rpc:async method=>{
    if(method!=='session/prompt')return {};
    await receive('session/update',{sessionId:'root',update:{
      sessionUpdate:'agent_message_chunk',content:{type:'text',text:'\n\nError: RetriableError: [unavailable] Failed to connect to the configured proxy'},
    }});
    return {stopReason:'end_turn'};
  }});
  const items=[];
  await assert.rejects(adapter.run('root','question',item=>items.push(item),{cwd:'/tmp'}),/Failed to connect/);
  assert.equal(items.at(-1).status,'failed');
  assert.equal(await continuationText(async()=>({items,cursor:null})), '');
});

test('Antigravity replay keeps the native delegation role, without treating its launch receipt as the child answer',async()=>{
  const adapter = new AntigravityAdapter('unused');
  adapter.withClient = async (cwd,operation,receive)=>operation({rpc:async method=>{
    assert.equal(cwd,'/tmp');assert.equal(method,'session/load');
    const update = data=>receive('session/update',{sessionId:'root',update:data});
    await update({sessionUpdate:'tool_call',name:'invoke_subagent',toolCallId:'launch',rawInput:{Role:'Reviewer'},status:'in_progress'});
    await update({sessionUpdate:'tool_call_update',toolCallId:'launch',status:'completed',content:[{content:{text:'Launch receipt'}}]});
    await update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'parent conclusion'}});
    return {};
  }});
  const page = await adapter.historyPage('root',null,{cwd:'/tmp'});
  assert.equal(activityType(page.items[0]),'subagent');assert.equal(activitySummary(page.items[0]),'已启动子代理');
  assert.equal(page.items[0].label,'Reviewer');assert.equal(page.items[0].activity,'subagent');
  const context = await continuationText(async()=>page);
  assert.match(context,/parent conclusion/);assert.doesNotMatch(context,/Launch receipt/);
});

test('DeepSeek Harness and Wanwu carry the completed child closing message from a native settlement notice',async()=>{
  const report = (seq,summary,answer) => dshItems('parent',{type:'user/message',seq,data:{
    source:{kind:'subagent-settled',form:'notice',summary,senderSessionId:'child-id'},
    content:[summary,'Its closing message:',answer].map(text=>({type:'text',text})),
  }});
  const items = [...report(1,'Background subagent child-id finished. It cannot receive follow-up messages.','confirmed result'),
    ...report(2,'Background subagent child-id was stopped before it finished.','unfinished result')];
  const history = await continuationText(async()=>({items,cursor:null}));
  assert.match(history,/confirmed result/);assert.doesNotMatch(history,/unfinished result|child-id/);
});

test('switching away from a failed first native turn can still recover the previous runtime',async()=>{
  const source={provider:'claude'},failed={provider:'cursor'};
  const replay=error=>runtimeHistoryPage([source],failed,null,async segment=>{
    if(segment===failed)throw error;
    return {items:[{kind:'message',role:'assistant',text:'original result'}],cursor:null};
  });
  const context=await continuationText(()=>replay(Error('session/load · Session "fixture" not found')));
  assert.match(context,/original result/);assert.match(context,/history was unavailable/);
  await assert.rejects(replay(Error('authentication required')),/authentication required/);
  await assert.rejects(replay(Error('session/load · Method not found')),/Method not found/);
});

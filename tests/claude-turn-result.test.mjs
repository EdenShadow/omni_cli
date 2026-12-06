import test from 'node:test';
import assert from 'node:assert/strict';
import {ClaudeAdapter,normalizeClaudeItems} from '../lib/desktop/runtimes.mjs';
import {claudeHistoryReader} from '../lib/shared/claude-content.mjs';

const stopped={type:'system',subtype:'task_notification',task_id:'old-shell',status:'stopped',summary:'Background shell command did not finish'};
const noReply='No response requested.';
const empty={type:'result',subtype:'success',result:'',num_turns:0,usage:{input_tokens:0,output_tokens:0},is_error:false};
const synthetic={type:'assistant',message:{model:'<synthetic>',content:[{type:'text',text:noReply}]}};

function fixture(output) {
  const adapter=new ClaudeAdapter('unused');
  const events=[];
  adapter.sdk=async()=>({query:({prompt,options})=>output(prompt[Symbol.asyncIterator](),options)});
  return {adapter,events,run:()=>adapter.run('resumed-session','把完成的视频发送到公屏',event=>events.push(event),{commandId:'current'})};
}

for(const queue of [1,0,undefined])test('resumed Claude consumes the original message after background cleanup, queued count '+queue,async()=>{
  const {run,events}=fixture(async function*(input){
    assert.equal((await input.next()).value.uuid,'current');
    yield stopped;
    yield synthetic;
    yield {...empty,result:noReply,queued_turn_count:queue};
    yield {type:'result',user_message_uuid:'other-task',result:'old result'};
    yield {type:'result',user_message_uuid:'current',result:'视频还在渲染。',usage:{input_tokens:17,output_tokens:4}};
  });
  assert.deepEqual(await run(),{cancelled:false});
  assert.equal(events.filter(e=>e.status==='stopped').length,1);
  assert.deepEqual(events.filter(e=>e.role==='assistant').map(e=>e.text),['视频还在渲染。']);
});

test('empty legacy result drains the submitted input, signals failure on EOF, and never resends',async()=>{
  const {run}=fixture(async function*(input){
    yield stopped;
    yield empty;
    assert.equal((await input.next()).value.uuid,'current');
    assert.equal((await input.next()).done,true);
  });
  await assert.rejects(run(),/尚未确认/);
});
test('an acknowledged zero-work placeholder also cannot complete a user request',async()=>{
  const {run}=fixture(async function*(){yield {...empty,user_message_uuid:'current',result:noReply};});
  await assert.rejects(run(),/尚未确认/);
});
test('SDK errors, local commands, real model replies and user quotes keep their meaning',async()=>{
  const fatal=fixture(async function*(){yield {...empty,is_error:true,result:'upstream error'};});
  await assert.rejects(fatal.run(),/upstream error/);
  const local=fixture(async function*(){yield {...empty,local_command:'clear'};});
  assert.deepEqual(await local.run(),{cancelled:false});
  const reply={type:'assistant',message:{model:'claude',content:[{type:'text',text:noReply}]}};
  const genuine=fixture(async function*(){yield reply;yield {...empty,result:noReply};});
  await genuine.run();
  assert.deepEqual(genuine.events.filter(e=>e.role==='assistant').map(e=>e.text),[noReply]);
  const history=claudeHistoryReader([synthetic,reply]);
  assert.deepEqual(history(synthetic),[]);
  assert.equal(history(reply)[0].text,noReply);
  assert.equal(normalizeClaudeItems({...synthetic,type:'user'})[0].text,noReply);
});

test('a real SDK transport keeps tool approval open after a stale result', {timeout:10000}, async t=>{
  const {mkdtemp,writeFile,rm,readFile}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const path=await import('node:path');
  const dir=await mkdtemp(path.join(tmpdir(),'omni-claude-turn-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const executable=path.join(dir,'fixture.js');
  // Exercise real SDK stdin, stdout and control frames without launching a model.
  await writeFile(executable,`
    const lines=require('node:readline').createInterface({input:process.stdin});
    const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');
    let current;
    lines.on('line',line=>{
      const m=JSON.parse(line);
      if(m.type==='control_request' && m.request.subtype==='initialize'){
        send({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{commands:[],agents:[],models:[]}}});
      }else if(m.type==='user'){
        current=m.uuid;
        require('node:fs').appendFileSync('submissions',current+'\\n');
        send(${JSON.stringify(stopped)});
        send(${JSON.stringify(synthetic)});
        send(${JSON.stringify({...empty,result:noReply,queued_turn_count:0})});
        setImmediate(()=>{
          if(process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS==='1')
            send({type:'system',subtype:'session_state_changed',state:'running'});
          send({type:'control_request',request_id:'permission',request:{subtype:'can_use_tool',tool_name:'Read',tool_use_id:'read',input:{file_path:'demo'}}});
        });
      }else if(m.type==='control_response' && m.response.request_id==='permission' && m.response.response?.behavior==='allow'){
        send({type:'result',subtype:'success',user_message_uuid:current,uuid:'result',result:'已完成',num_turns:1,usage:{input_tokens:5,output_tokens:3}});
      }
    });
  `);
  const approvals=[],events=[];
  const adapter=new ClaudeAdapter(executable,async request=>{approvals.push(request);return true;});
  const session=await adapter.create(dir);
  t.after(()=>adapter.close());
  assert.deepEqual(await adapter.run(session,'检查进度',e=>events.push(e),{commandId:'current',fresh:true}),{cancelled:false});
  assert.equal(approvals.length,1);
  assert.deepEqual(events.filter(e=>e.role==='assistant').map(e=>e.text),['已完成']);
  assert.equal(await readFile(path.join(dir,'submissions'),'utf8'),'current\n');
});

test('a tool-only turn completes once without presenting the synthetic result as text',async()=>{
  const f=fixture(async function*(){
    yield {type:'assistant',message:{content:[{type:'tool_use',name:'Read',id:'file',input:{}}]}};
    yield {type:'user',message:{content:[{type:'tool_result',tool_use_id:'file',content:'ok'}]}};
    yield {...empty,user_message_uuid:'current',result:noReply};
  });
  assert.deepEqual(await f.run(),{cancelled:false});
  assert.ok(f.events.some(e=>e.kind==='tool' && e.output==='ok'));
  assert.deepEqual(f.events.filter(e=>e.role==='assistant'),[]);
});

test('while waiting for our result the user can still cancel',async()=>{
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const f=fixture(async function*(input,{abortController}){
    await input.next();
    yield {...empty,queued_turn_count:1};
    release();
    await new Promise(resolve=>abortController.signal.addEventListener('abort',resolve,{once:true}));
  });
  const done=f.run();
  await wait;
  await f.adapter.cancel('resumed-session');
  assert.deepEqual(await done,{cancelled:true});
});

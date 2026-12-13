import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {parse} from 'yaml';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {findDesktopDsh,desktopDshLaunch} from '../lib/desktop/dsh-desktop.mjs';
import {dshSharingSettings} from '../lib/desktop/dsh-sharing-settings.mjs';
import {splitDshContext} from '../lib/desktop/dsh-host-plugin.mjs';
import {dshHostPlugin} from '../lib/desktop/dsh-paths.mjs';
import {DshAdapter, ExternalDshAdapter} from '../lib/desktop/dsh-adapter.mjs';

const executable = findDesktopDsh();

// Start the published Electron desktop host with its normal profile lookup.
// A fixture-only stdio plugin drives the native side in place of window input.
function launchNativeDesktop(adapter,options,home,modelPatch){
  const profile=path.join(home,'profiles','desktop');
  mkdirSync(profile,{recursive:true});
  writeFileSync(path.join(profile,'package.json'),JSON.stringify({name:'dsh-profile-desktop',private:true,
    dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app']}}}));
  const rows=JSON.parse(readFileSync(modelPatch,'utf8'));
  rows.push({insert:[{id:'test-driver',name:pathToFileURL(dshHostPlugin()).href}]});
  writeFileSync(path.join(profile,'cordis.patch.yml'),JSON.stringify(rows));
  dshSharingSettings('enable',home);
  const entry=path.join(path.dirname(desktopDshLaunch(executable).args[1]),'index.js');
  const runtime=path.resolve(path.dirname(entry),'../../../..');
  const primary=path.join(runtime,'../../runtime/primary-runtime');
  const child=adapter.child=spawn(executable,['--expose-internals',entry,runtime,profile,primary],{
    env:{...process.env,...options.environment(),DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1',DSH_TELEMETRY_DISABLED:'1'},
    stdio:['pipe','ignore','ignore','pipe','ipc'],windowsHide:true,
  });
  const ready=Promise.withResolvers();
  ready.promise.catch(()=>{});
  adapter.start=()=>ready.promise;
  child.on('message',message=>{
    // 0.3+ waits for the desktop parent's per-launch secret before loading
    // the profile. Keep this fixture isolated from the real desktop gateway.
    if(message.type==='starting')child.send({type:'desktop-auth',secret:randomBytes(32).toString('base64url')});
    if(message.type==='ready')ready.resolve();
    if(message.type==='fatal')ready.reject(Error('Isolated native desktop profile failed to start'));
  });
  child.once('error',error=>{ready.reject(error);adapter.fail(error);});
  child.once('exit',()=>{const error=Error('Native desktop fixture stopped');ready.reject(error);adapter.fail(error);});
  createInterface({input:child.stdio[3]}).on('line',line=>void adapter.receive(JSON.parse(line)));
}

for(const shared of [false,true])test(shared?'the native Harness stays open and handles the Wanwu turn in the same session':'Harness writers hand off the same conversation in both directions, including a busy native owner', {
  skip: !executable, timeout: 120_000,
}, async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'wanwu-harness-test-'));
  const home = path.join(root, 'home'), cwd = path.join(root, 'project');
  mkdirSync(cwd);
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const nativeStarted = Promise.withResolvers(), nativeFinish = Promise.withResolvers();
  const sharedStarted = Promise.withResolvers(), sharedFinish = Promise.withResolvers();
  const requests=[];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url.endsWith('/models')) {
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(JSON.stringify({data:[{id:'fixture'}]}));
      return;
    }
    requests.push(JSON.parse(body).messages);
    if (body.includes('slow-test-turn')) {
      started.resolve();
      await finish.promise;
    }
    if (body.includes('native-turn-in-progress')) {
      nativeStarted.resolve();
      await nativeFinish.promise;
    }
    if(body.includes('cancel-shared-active-turn')){
      sharedStarted.resolve();
      await sharedFinish.promise;
    }
    res.writeHead(200, {'Content-Type':'text/event-stream'});
    for (const [delta, reason] of [[{role:'assistant'},null],[{content:'fixture reply'},null],[{},'stop']]) {
      const frame = {id:'test',object:'chat.completion.chunk',created:1,model:'fixture',
        choices:[{index:0,delta,finish_reason:reason}]};
      res.write('data: ' + JSON.stringify(frame) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  const patch = path.join(root, 'models.json');
  writeFileSync(patch, JSON.stringify([
    {id:'llm-pi-ai',config:{providers:{fixture:{api:'openai-completions',
      apiKeyEnv:'WANWU_DSH_TEST_KEY',baseURL:'http://127.0.0.1:'+server.address().port+'/v1',
      models:[{id:'fixture',name:'Fixture'}]}}}},
    {id:'agent-default-model',config:{provider:'fixture',model:'fixture'}},
    {id:'session-title-llm',disabled:true},
  ]));
  const options = {home:()=>home,patches:[patch],environment:()=>({
    HOME:root,USERPROFILE:root,DSH_AGENTS_HOME:path.join(root,'agents'),
    XDG_CONFIG_HOME:path.join(root,'config'),XDG_DATA_HOME:path.join(root,'data'),WANWU_DSH_TEST_KEY:'local-fixture',
  })};
  let lookups=0;
  const wanwu = new ExternalDshAdapter(()=>{lookups++;return executable;}, ()=>false, options);
  const native = new DshAdapter(executable, ()=>false, options);
  if(shared)launchNativeDesktop(native,options,home,patch);
  t.after(async () => {
    finish.resolve(); nativeFinish.resolve(); sharedFinish.resolve();
    const hosts = [wanwu,native,...wanwu.writers];
    const exits = hosts.filter(h=>h.child).map(h=>once(h.child,'exit'));
    wanwu.close();native.close();
    await Promise.allSettled(exits);
    server.closeAllConnections();server.close();rmSync(root,{recursive:true,force:true});
  });
  assert.ok((await wanwu.models()).some(model=>model.id==='fixture::fixture'));
  const first = await wanwu.create(cwd);
  const second = await wanwu.create(cwd);
  assert.equal(lookups,3,'the persistent reader and each new writer resolve the installation independently');
  const slow = wanwu.run(second,'slow-test-turn',()=>{});
  slow.catch(()=>{});
  await Promise.race([started.promise,slow.then(()=>assert.fail('delayed turn ended early'))]);
  await assert.rejects(native.rpc('configure',{sessionId:second}), /占用/);
  const commandId='11111111-1111-4111-8111-111111111111';
  const metadata='<wanwu scope="'+commandId+'" from="Ethan" />\n$wanwu-skills-sync\nLocal attachments (read as needed):\nfixture.txt';
  await wanwu.run(first,'你好\n\n'+metadata,()=>{},{commandId});
  const events=(await native.rpc('inspect',{sessionId:first})).events;
  const bubbles=events.filter(e=>e.type==='user/message'&&e.data.source.kind==='user');
  assert.deepEqual(bubbles.map(e=>e.data.content),[[{type:'text',text:'你好'}]]);
  assert.equal(bubbles[0].data.source.rpcId,commandId);
  assert.ok(JSON.stringify(requests.at(-1)).includes(JSON.stringify(metadata).slice(1,-1)));
  const history = await native.history(first);
  assert.equal(history.find(m=>m.role==='user')?.commandId,commandId);
  assert.equal(history.filter(m=>m.role==='user' && m.text==='你好').length,1);
  assert.equal(history.filter(m=>m.role==='assistant' && m.text==='fixture reply').length,1);
  // Warm the same passive reader the desktop bridge keeps across refreshes.
  const readTail=async()=> (await wanwu.historyPage(first)).items;
  assert.equal((await readTail()).filter(m=>m.role==='assistant').length,1);
  const watch=new AbortController();
  let changed=Promise.withResolvers();
  t.after(()=>watch.abort());
  const watching=await wanwu.followHistory(first,watch.signal,()=>changed.resolve(true));
  const nativeTurn = native.run(first,'native-turn-in-progress',()=>{});
  nativeTurn.catch(()=>{});
  await Promise.race([nativeStarted.promise,nativeTurn.then(()=>assert.fail('native turn ended early'))]);
  assert.ok(JSON.stringify(requests.at(-1)).includes(JSON.stringify(metadata).slice(1,-1)));
  if(watching)assert.equal(await Promise.race([changed.promise,delay(2000,false,{ref:false})]),true);
  t.diagnostic('Native history notification: '+watching);
  assert.equal((await readTail()).filter(m=>m.text==='native-turn-in-progress').length,1);
  function submit(text){
    const waiting=Promise.withResolvers(),events=[];
    const turn=wanwu.run(first,text,event=>{
      events.push(event);
      if(event.id?.startsWith('dsh-writer:')&&event.status==='inProgress')waiting.resolve();
    });
    turn.catch(()=>{});
    return {turn,events,wait:()=>Promise.race([waiting.promise,turn.then(()=>assert.fail('turn finished before waiting'))])};
  }
  const cancelled=submit('cancel-while-waiting');
  await cancelled.wait();
  assert.equal(wanwu.canSteer(first),false);
  await wanwu.cancel(first);
  await assert.rejects(cancelled.turn,{code:'WANWU_CANCELLED'});
  const pending=submit('send-once-after-handoff');
  await pending.wait();
  finish.resolve();await slow;
  await native.rpc('configure',{sessionId:second});
  changed=Promise.withResolvers();
  nativeFinish.resolve();
  assert.equal((await nativeTurn).cancelled,false);
  if(watching)assert.equal(await Promise.race([changed.promise,delay(2000,false,{ref:false})]),true);
  watch.abort();
  assert.ok((await readTail()).filter(m=>m.role==='assistant'&&m.text==='fixture reply').length>=2);
  if(!shared){
    // Without the optional native plugin, the writer may remain held after idle.
    await delay(1100);
    const heldHistory=await native.history(first);
    assert(!heldHistory.some(m=>['cancel-while-waiting','send-once-after-handoff'].includes(m.text)));
    await native.releaseWriter();
  }
  assert.equal((await pending.turn).cancelled,false);
  assert.deepEqual(pending.events.filter(e=>e.id?.startsWith('dsh-writer:')).map(e=>e.status),['inProgress','completed']);
  const after=shared?await native.history(first):await wanwu.history(first);
  assert.deepEqual(after.filter(m=>m.role==='user').map(m=>m.text),['你好','native-turn-in-progress','send-once-after-handoff']);
  assert.equal(after.filter(m=>m.role==='assistant'&&m.text==='fixture reply').length,3);
  if(shared){
    await assert.rejects(wanwu.run(first,'incompatible access',()=>{},{access:'full'}),/权限/);
    assert(!(await native.history(first)).some(m=>m.text==='incompatible access'));
    const remote=wanwu.run(first,'cancel-shared-active-turn',()=>{});
    await Promise.race([sharedStarted.promise,remote.then(()=>assert.fail('shared turn ended early'))]);
    const next='native-queued-follow-up';
    await native.rpc('prompt',{sessionId:first,requestId:next,mode:'queue',content:native.content(next)});
    await wanwu.cancel(first);
    sharedFinish.resolve();
    assert.equal((await remote).cancelled,true);
    // Native cancellation pauses the inbox. Its next send wakes it and must
    // retain the queued message, even after the shared connection is gone.
    assert.equal((await native.run(first,'native follow-up',()=>{})).cancelled,false);
    assert.equal((await native.rpc('run-state',{sessionId:first,requestId:next})).reason?.kind,'completed');
    const visible=await wanwu.history(first);
    for(const text of [next,'cancel-shared-active-turn','native follow-up'])assert.equal(visible.filter(m=>m.text===text).length,1);
  }
});

test('context is bound to this submission and keeps pasted examples and image blocks intact',()=>{
  const rpcId='22222222-2222-4222-8222-222222222222';
  const marker='<wanwu scope="'+rpcId+'" />\n$wanwu-skills-sync';
  const example='保留示例\n\n'+marker;
  const image={type:'image',mediaType:'image/png',data:'fixture'};
  const message={id:'original',role:'user',source:{kind:'user',rpcId},content:[{type:'text',text:example+'\n\n'+marker},image]};
  const [visible,context]=splitDshContext(message);
  assert.deepEqual(visible.content,[{type:'text',text:example},image]);
  assert.equal(visible.id,message.id);
  assert.equal(context.content[0].text,marker);
  assert.notEqual(context.id,message.id);
  for(const source of [{kind:'user',rpcId:'33333333-3333-4333-8333-333333333333'},{kind:'user'},{kind:'other',rpcId}]){
    const other={...message,source};
    assert.deepEqual(splitDshContext(other),[other]);
  }
});

test('enabling and disabling sharing preserves other native plugin settings',t=>{
  const home=mkdtempSync(path.join(tmpdir(),'wanwu-profile-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const dir=path.join(home,'profiles','desktop'),file=path.join(dir,'cordis.patch.yml');
  mkdirSync(dir,{recursive:true});
  const previous='# User configuration\n- id: example\n  config:\n    arbitrary: value\n';
  writeFileSync(file,previous);
  assert.deepEqual(dshSharingSettings('status',home),{enabled:false});
  assert.deepEqual(dshSharingSettings('refresh',home),{enabled:false});
  assert.equal(readFileSync(file,'utf8'),previous);
  dshSharingSettings('enable',home);
  const saved=readFileSync(file,'utf8');
  assert.match(saved,/# User configuration/);
  assert.deepEqual(dshSharingSettings('refresh',home),{enabled:true});
  assert.equal(readFileSync(file,'utf8'),saved);
  assert.deepEqual(parse(saved)[0],parse(previous)[0]);
  dshSharingSettings('enable',home);
  assert.equal(readFileSync(file,'utf8'),saved);
  assert.deepEqual(dshSharingSettings('status',home),{enabled:true});
  dshSharingSettings('disable',home);
  assert.deepEqual(parse(readFileSync(file,'utf8')),parse(previous));
  const custom='- insert:\n    - id: wanwu-native-session-sharing\n      name: custom-plugin\n';
  writeFileSync(file,custom);
  assert.throws(()=>dshSharingSettings('enable',home),/同名/);
  assert.equal(readFileSync(file,'utf8'),custom);
});

test('only writer acquisition is retried, never configuration errors or a submitted prompt',async()=>{
  for(const failure of ['acquire-writer','configure','prompt']){
    const adapter=new DshAdapter('unused',()=>false),calls=[];
    adapter.sessionWriter=true;
    adapter.rpc=async method=>{
      calls.push(method);
      if(method===failure){
        const error=Error('fixture failure');
        if(method!=='acquire-writer')error.code='session/writer-held';
        throw error;
      }
      return {};
    };
    await assert.rejects(adapter.run('same','send once',()=>{}),/fixture failure/);
    const phases=['acquire-writer','configure','prompt'];
    assert.deepEqual(calls,phases.slice(0,phases.indexOf(failure)+1));
  }
});

test('cancelling after acquisition but before configuration finishes never sends or cancels a native prompt',async()=>{
  const adapter=new DshAdapter('unused',()=>false);
  const started=Promise.withResolvers(),finish=Promise.withResolvers(),calls=[];
  adapter.sessionWriter=true;
  adapter.rpc=async method=>{
    calls.push(method);
    if(method==='configure'){started.resolve();await finish.promise;}
    return {};
  };
  const turn=adapter.run('same','cancel before sending',()=>{});
  await started.promise;
  await adapter.cancel('same');
  finish.resolve();
  await assert.rejects(turn,{code:'WANWU_CANCELLED'});
  assert.deepEqual(calls,['acquire-writer','configure']);
});

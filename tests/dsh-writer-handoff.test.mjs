import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {findDesktopDsh} from '../lib/desktop/dsh-desktop.mjs';
import {DshAdapter, ExternalDshAdapter} from '../lib/desktop/dsh-adapter.mjs';

const executable = findDesktopDsh();

test('an idle Harness writer hands off the same conversation while a separate turn keeps running', {
  skip: !executable, timeout: 120_000,
}, async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'wanwu-harness-test-'));
  const home = path.join(root, 'home'), cwd = path.join(root, 'project');
  mkdirSync(cwd);
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url.endsWith('/models')) {
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(JSON.stringify({data:[{id:'fixture'}]}));
      return;
    }
    if (body.includes('slow-test-turn')) {
      started.resolve();
      await finish.promise;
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
  const wanwu = new ExternalDshAdapter(executable, ()=>false, options);
  const native = new DshAdapter(executable, ()=>false, options);
  t.after(async () => {
    finish.resolve();
    const hosts = [wanwu,native,...wanwu.writers];
    const exits = hosts.filter(h=>h.child).map(h=>once(h.child,'exit'));
    wanwu.close();native.close();
    await Promise.allSettled(exits);
    server.closeAllConnections();server.close();rmSync(root,{recursive:true,force:true});
  });
  const first = await wanwu.create(cwd);
  const second = await wanwu.create(cwd);
  const slow = wanwu.run(second,'slow-test-turn',()=>{});
  slow.catch(()=>{});
  await Promise.race([started.promise,slow.then(()=>assert.fail('delayed turn ended early'))]);
  await assert.rejects(native.rpc('configure',{sessionId:second}), /占用/);
  await wanwu.run(first,'你好',()=>{});
  const history = await native.history(first);
  assert.equal(history.filter(m=>m.role==='user' && m.text==='你好').length,1);
  assert.equal(history.filter(m=>m.role==='assistant' && m.text==='fixture reply').length,1);
  await native.rpc('configure',{sessionId:first});
  await assert.rejects(wanwu.run(first,'rejected-before-admission',()=>{}), /占用/);
  assert(!(await native.history(first)).some(m=>m.text==='rejected-before-admission'));
  await assert.rejects(native.rpc('configure',{sessionId:second}), /占用/);
  finish.resolve();await slow;
  await native.rpc('configure',{sessionId:second});
});

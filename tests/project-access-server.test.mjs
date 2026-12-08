import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadState} from '../src/state.mjs';

const binary = fileURLToPath(new URL('../bin/omni.mjs', import.meta.url));
const run = promisify(execFile);
test('CLI enforces live member grants, handles individual copies, and includes new devices in all', {
  skip: !process.env.OMNI_WANWU_SOURCE, timeout: 60000
}, async t => {
  const {fixture, enqueue, until} = await import('./helpers/bridge-fixture.mjs');
  const f = await fixture({grantMemberDevices:false});
  t.after(() => f.close());
  const p = f.project.id, member = f.other.user.id, project = '/projects/' + p;
  const ownerApi = (route, method, body) => f.call(route, f.owner.token, method, body);
  function terminal(user) {
    const state = loadState(join(f.dir, user.user.id));
    Object.assign(state.store, {userId:user.user.id, token:user.token, endpoint:f.devices[0].b.store.endpoint});
    state.save();
    return async (...args) => JSON.parse((await run(process.execPath, [binary, ...args], {
      env:{...process.env, OMNI_HOME:state.directory}
    })).stdout);
  }
  const owner = terminal(f.owner), teammate = terminal(f.other);
  const access = ['projects', 'device-access', p, member];
  assert.equal((await owner(...access)).mode,'none');
  assert.equal((await owner('projects','members',p)).find(r=>r.id===member).role,'member');
  const denied = /这台电脑你没有权限使用，请联系管理员/;
  const [first, second] = f.devices;
  const firstId = first.bound.device.id;
  assert.ok((await teammate('projects','devices',p)).every(d=>d.deviceDenied));
  await assert.rejects(teammate('sessions','show',p,first.session.id), denied);
  await assert.rejects(teammate(...access,'all'), /Project management permission required/);

  await ownerApi(project+'/members/'+member,'PATCH',{role:'admin'});
  assert.equal((await teammate(...access)).mode,'none');
  const copy = await ownerApi(project+'/devices/'+firstId+'/copy','POST',{requestId:randomUUID()});
  await ownerApi(project+'/devices/'+copy.id,'PATCH',{boundSessionId:first.session.id});
  await teammate(...access, 'selected', copy.id);
  let desks = await teammate('projects','devices',p);
  assert.equal(desks.find(d=>d.id===firstId).deviceDenied,true);
  assert.equal(desks.find(d=>d.id===copy.id).deviceDenied,false);
  first.b.adapter('codex').models = async () => [{id:'fixture-model',name:'Test model',efforts:['high']}];
  assert.equal((await teammate('sessions','models',p,first.session.id)).models[0].id,'fixture-model');
  assert.equal((await teammate('sessions','model',p,first.session.id,'--model','fixture-model','--effort','high')).effort,'high');
  await assert.rejects(teammate('sessions','show',p,second.session.id), denied);

  await enqueue(f,first,'Confirm project device access',f.other.token);
  await until(()=>first.runs.length===1);
  first.finish();
  await assert.rejects(enqueue(f,second,'Denied original',f.other.token), {status:403});
  assert.equal(second.runs.length,0);
  await owner(...access,'all');
  const later = await ownerApi('/devices/bind','POST',{installation:randomUUID(),name:'Later',platform:'test',runtimes:['codex']});
  await ownerApi(project+'/devices','POST',{deviceId:later.device.id});
  const laterCopy = await ownerApi(project+'/devices/'+later.device.id+'/copy','POST',{requestId:randomUUID()});
  desks = await teammate('projects','devices',p);
  for (const id of [later.device.id,laterCopy.id]) assert.equal(desks.find(d=>d.id===id).deviceDenied,false);
  await owner(...access,'none');
  await assert.rejects(teammate('sessions','models',p,first.session.id),denied);
  assert.deepEqual((await teammate('sessions','list',p)).items,[]);
  await assert.rejects(enqueue(f,first,'Revoked copy',f.other.token), {status:403});
  assert.equal(first.runs.length,1);
});

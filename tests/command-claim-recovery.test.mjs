import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

test('the packaged Omni bridge retries an ordinary claim across losses before and after server commit', {
  skip: !process.env.OMNI_WANWU_SOURCE,
}, async () => {
  const {fixture,until} = await import('./helpers/bridge-fixture.mjs');
  const f = await fixture();
  try {
    const d = f.devices[0], id = randomUUID(), attempts = [];
    const request = d.b.request;
    let allowReceipt = false;
    d.b.request = async (route, method, body, device) => {
      if (route !== '/api/bridge/commands/'+id+'/claim') return request(route,method,body,device);
      attempts.push(body.claimAttempt);
      if (attempts.length === 1) throw Error('Request lost before commit');
      const receipt = await request(route,method,body,device);
      if (!allowReceipt) throw Error('Response lost after commit');
      return receipt;
    };
    await f.call('/sessions/'+d.session.id+'/commands', f.owner.token, 'POST', {id,prompt:'Test receipt'});
    await until(()=>attempts.length && !d.b.pumping);
    await d.b.pump();
    assert.equal(f.app.db.prepare('SELECT status FROM commands WHERE id=?').get(id).status,'running');
    assert.equal(d.runs.length,0);
    allowReceipt = true;
    await d.b.pump();
    await until(()=>d.runs.length===1);
    await d.b.pump();
    assert.equal(d.runs.length,1);
    assert.equal(d.runs[0].options.commandId,id);
    assert.ok(attempts.length>=3);
    assert.equal(new Set(attempts).size,1);
    d.finish();
    await until(()=>f.app.db.prepare('SELECT status FROM commands WHERE id=?').get(id).status==='done');
    assert.equal(f.app.db.prepare('SELECT * FROM command_claim_receipts WHERE command_id=?').get(id),undefined);
  } finally {
    await f.close();
  }
});

test('an executing CLI command finishes once after its device credential expires', {
  skip: !process.env.OMNI_WANWU_SOURCE,
}, async () => {
  const {fixture,enqueue,until}=await import('./helpers/bridge-fixture.mjs');
  const f=await fixture();
  try {
    const d=f.devices[0],bridge=d.b;
    const id=await enqueue(f,d,'Keep this turn active through reconnect');
    await until(()=>d.runs.length===1);
    const status=()=>f.app.db.prepare('SELECT status FROM commands WHERE id=?').get(id).status;
    const {installation}=f.app.db.prepare('SELECT installation FROM devices WHERE id=?').get(d.bound.device.id);
    const rotated=await f.call('/auth/login',null,'POST',{username:'skill_test_owner',password:'test-password-only',installation});
    let renewals=0;
    bridge.recoverBinding=async(force)=>{
      if(!force)return;
      renewals++;
      d.bound.deviceToken=bridge.store.deviceToken=rotated.deviceBinding.deviceToken;
    };
    const socket=bridge.ws;socket.close();await until(()=>socket.readyState===3);
    await bridge.resume();await bridge.resume();
    await until(()=>bridge.ws!==socket&&bridge.ws?.readyState===1);
    assert.equal(renewals,1);
    assert.equal(status(),'running');
    d.finish();
    await until(()=>status()==='done');
    assert.equal(d.runs.length,1);
  } finally {
    await f.close();
  }
});

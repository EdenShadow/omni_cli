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

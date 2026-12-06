import test from 'node:test';
import assert from 'node:assert/strict';
import {ClaudeAdapter} from '../lib/desktop/runtimes.mjs';
import {DshAdapter} from '../lib/desktop/dsh-adapter.mjs';

test('Claude keeps a quiet SDK stream open until its result arrives', async t => {
  t.mock.timers.enable({apis:['setTimeout', 'setInterval']});
  const adapter = new ClaudeAdapter('unused');
  const events = [];
  t.mock.method(adapter, 'sdk', async () => ({
    query: ({options}) => (async function* () {
      t.mock.timers.tick(90 * 60_000);
      assert.equal(options.abortController.signal.aborted, false);
      yield {type:'result', subtype:'success', is_error:false};
    })(),
  }));
  const result = await adapter.run('session', 'long task', event => events.push(event), {fresh:true});
  assert.deepEqual(result, {cancelled:false});
  assert.ok(events.some(event => event.kind === 'usage'));
});

for (const provider of ['dsh']) test(`${provider} waits for the accepted request's own terminal event`, async t => {
  t.mock.timers.enable({apis:['setTimeout', 'setInterval']});
  const adapter = new DshAdapter('unused', null, {provider});
  const ready = Promise.withResolvers();
  const requests = [];
  t.mock.method(adapter, 'rpc', async method => {
    requests.push(method);
    return {};
  });
  const result = adapter.run('session', 'long task', () => {}, {commandId:'request', onSteerReady:ready.resolve});
  await ready.promise;
  const event = (seq, type, data) => adapter.receive({method:'event', params:{sessionId:'session', event:{seq,type,data}}});
  await event(1, 'turn/start', {turn:7});
  await event(2, 'user/message', {turn:7, source:{kind:'user',rpcId:'request'}});
  t.mock.timers.tick(90 * 60_000);
  assert.equal(adapter.canSteer('session'), true);
  await event(3, 'turn/end', {turn:7, reason:{kind:'completed'}});
  assert.deepEqual(await result, {cancelled:false});
  assert.equal(requests.filter(method => method === 'prompt').length, 1);
  assert.ok(!requests.includes('cancel'));
});

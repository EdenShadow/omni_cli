import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setImmediate as flush} from 'node:timers/promises';
import {loadState} from '../src/state.mjs';
import {startAccountRenewal} from '../src/account-request.mjs';

function setup(t){
  const dir=mkdtempSync(path.join(tmpdir(),'omni-renew-'));
  const state=loadState(dir);
  Object.assign(state.store,{endpoint:'http://localhost:4812',userId:'sample',token:'account',deviceToken:'bridge'});
  state.save();
  const calls=[],warnings=[],bridge={started:true,ws:{readyState:1}};
  t.mock.timers.enable({apis:['setInterval']});
  const fetcher=t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push({url,options});
    return Response.json({});
  });
  const stop=startAccountRenewal(state,bridge,message=>warnings.push(message));
  t.after(()=>{stop();rmSync(dir,{recursive:true,force:true});});
  const tick=async()=>{t.mock.timers.tick(3600000);await flush();};
  return {state,bridge,stop,calls,warnings,tick,fetcher};
}

test('only the online daemon renews its own login, with account credentials',async t=>{
  const {state,bridge,stop,calls,tick}=setup(t);
  bridge.ws.readyState=3;await tick();
  assert.equal(calls.length,0);
  bridge.ws.readyState=1;await tick();
  assert.equal(calls.length,1);
  assert.equal(calls[0].url.pathname,'/api/me');
  assert.equal(calls[0].options.headers.Authorization,'Bearer account');
  const replacement=loadState(state.directory);
  replacement.store.token='different';replacement.save();
  await tick();assert.equal(calls.length,1);
  state.save();stop();await tick();assert.equal(calls.length,1);
});

test('no concurrent requests, transient failures retry, authorization failures stop with one notice',async t=>{
  const {tick,bridge,warnings,fetcher}=setup(t);
  const pending=Promise.withResolvers();
  fetcher.mock.mockImplementationOnce(()=>pending.promise);
  await tick();await tick();assert.equal(fetcher.mock.callCount(),1);
  pending.resolve(Response.json({}, {status:503}));await flush();
  await tick();assert.equal(fetcher.mock.callCount(),2);
  fetcher.mock.mockImplementationOnce(async()=>Response.json({}, {status:401}));
  await tick();await tick();
  assert.equal(fetcher.mock.callCount(),3);
  assert.equal(warnings.length,1);
  assert.equal(bridge.started,true);
});

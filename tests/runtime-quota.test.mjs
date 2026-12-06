import test from 'node:test';
import assert from 'node:assert/strict';
import {agyQuota,claudeQuota,codexQuota,cursorQuota,readRuntimeQuota,walletQuota} from '../lib/desktop/runtime-quota.mjs';
import {dshQuota} from '../lib/desktop/dsh-quota.mjs';

test('read-only subscription windows preserve zero vs missing, units, groups and reset time',()=>{
  const iso='2026-12-08T05:00:00Z',ms=Date.parse(iso);
  assert.deepEqual(claudeQuota({rate_limits_available:true,rate_limits:{five_hour:{utilization:100,resets_at:iso},seven_day:{utilization:null}}}),[{kind:'window',minutes:300,remaining:0,resetsAt:ms}]);
  assert.deepEqual(claudeQuota({rate_limits_available:false}),[]);
  assert.equal(codexQuota({rateLimitsByLimitId:{codex:{secondary:{usedPercent:0,windowDurationMins:10080,resetsAt:ms/1000}}}})[0].resetsAt,ms);
  const r=agyQuota({command:{name:'usage',data:{groups:[{name:'Gemini',buckets:[{window:'weekly',remaining_fraction:.5,reset_time:iso},{window:'5h',remaining_fraction:1,reset_time:'1970-01-01T00:00:00Z'}]}]}}});
  assert.deepEqual(r.map(v=>[v.minutes,v.remaining,v.group,v.resetsAt]),[[300,100,'Gemini',undefined],[10080,50,'Gemini',ms]]);
  assert.deepEqual(cursorQuota({planUsage:{autoPercentUsed:0,apiPercentUsed:70}}).map(v=>[v.kind,v.remaining]),[['model',100],['api',30]]);
  assert.equal(cursorQuota({planUsage:{includedSpend:25,limit:100}})[0].remaining,75);
  assert.deepEqual(cursorQuota({planUsage:{limit:0}}),[]);
});
test('wallets preserve currency and zero without exposing raw account details',async()=>{
  assert.deepEqual(walletQuota([{currency:'CNY',balance:'0.00',key:'private'},{currency:'USD',balance:''}]),[{kind:'money',currency:'CNY',amount:0}]);
  const result=await readRuntimeQuota({builtinRuntime:{balance:async()=>({points:0,secret:'private'})}},'wanwu');
  assert.deepEqual(result.metrics,[{kind:'points',amount:0}]);
  await assert.rejects(()=>readRuntimeQuota({builtinRuntime:{balance:async()=>({error:'unauthorized'})}},'wanwu'));
});
test('DSH charges the selected trusted route and does not resolve credentials for unrelated providers',async t=>{
  const calls=[],config={providers:{get:()=>({team:{baseURL:'https://quikwin.ai/v1',apiKeyEnv:'TEAM'},other:{baseURL:'https://unrelated.example',displayName:'快赢',apiKeyEnv:'TEAM'}})}};
  const ctx={loader:{entries:()=>[{options:{id:'llm-pi-ai'},fiber:{effectiveConfig:config}}]},get:name=>name==='credentials'?{resolve:async key=>{calls.push(key);return {value:'fixture-key'};}}:undefined};
  t.mock.method(globalThis,'fetch',async(url,init)=>{assert.equal(url,'https://quikwin.ai/api/auth/billing/balance');assert.equal(init.headers.Authorization,'Bearer fixture-key');assert.equal(init.redirect,'error');return Response.json({data:{balance_points:42}});});
  assert.deepEqual(await dshQuota(ctx,'other'),[]);assert.deepEqual(calls,[]);
  assert.deepEqual(await dshQuota(ctx,'team'),[{kind:'points',amount:42}]);
  assert.deepEqual(calls,['TEAM']);
});

test('Cursor sends its configured login only to its billing service and returns quota fields',async t=>{
  const {readCursorQuota}=await import('../lib/desktop/cursor-quota.mjs');
  const original=process.env.CURSOR_API_KEY;
  process.env.CURSOR_API_KEY='test-only';
  try{
    t.mock.method(globalThis,'fetch',async(url,options)=>{
      assert.equal(url,'https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage');
      assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer test-only');
      return Response.json({billingCycleEnd:'1800000000000',planUsage:{autoPercentUsed:80,apiPercentUsed:43},privateAccount:'omit'});
    });
    assert.deepEqual(await readCursorQuota(),[{kind:'model',remaining:20,resetsAt:1800000000000},{kind:'api',remaining:57,resetsAt:1800000000000}]);
  }finally{if(original===undefined)delete process.env.CURSOR_API_KEY;else process.env.CURSOR_API_KEY=original;}
});

test('retries quota delivery without rereading the account after a lost receipt',async()=>{
  const {DeviceWorkbench}=await import('../lib/desktop/workbench.mjs');
  const {setImmediate:next}=await import('node:timers/promises');
  let reads=0,posts=0;
  const workbench=new DeviceWorkbench({store:{deviceToken:'fixture',endpoint:'local'},request:async()=>{if(++posts===1)throw Error('lost');}});
  workbench.perform=async()=>{reads++;return {metrics:[],checkedAt:Date.now()};};
  const request={id:'fixture'};
  workbench.deliverQuota(request);workbench.deliverQuota(request);await next();
  workbench.deliverQuota(request);await next();
  assert.equal(posts,2);assert.equal(reads,1);
});

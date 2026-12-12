import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRegionalDownload} from '../lib/desktop/cdn-download.mjs';
const original='https://download.wanwu321.com/chat/files/abc/%E6%B5%8B?sign=test&x=1';
const region=()=>new Response(null,{headers:{'X-Wanwu-Region':'CN'}});
test('mainland downloads share a public probe and preserve signed paths and Range',async()=>{
  let probes=0;
  const download=createRegionalDownload(async(value,options)=>{
    const url=new URL(value);
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    if(url.hostname==='wanwu321.com'){
      probes++;
      assert.equal(url.search,'?file=stable-mac-arm64.json');
      assert.equal(options.headers,undefined);
      return region();
    }
    assert.equal(url.href,original.replace('download.wanwu321.com','files.wanwu123.cn'));
    assert.equal(options.headers.Range,'bytes=0-2');
    return new Response('abc',{status:206});
  });
  const responses=await Promise.all([1,2].map(()=>download(original,{headers:{Range:'bytes=0-2'}})));
  assert.equal(probes,1);
  for(const response of responses)assert.equal(await response.text(),'abc');
  await assert.rejects(download('https://files.wanwu123.cn/chat?sign=untrusted'),/Invalid CDN/);
});
test('unknown or foreign regions stay on original CDN, edge errors fall back once',async()=>{
  for(const mock of ['foreign','noProbe','offline','403','rangeIgnored']){
    const calls=[];
    const download=createRegionalDownload(async value=>{
      const url=new URL(value);
      calls.push(url.hostname);
      if(url.hostname==='wanwu321.com'){
        if(mock==='noProbe')throw Error();
        return mock==='foreign'?new Response():region();
      }
      if(url.hostname==='files.wanwu123.cn'){
        if(mock==='offline')throw Error();
        return new Response('error',{status:mock==='403'?403:200});
      }
      return new Response('ok',{status:206});
    });
    assert.equal(await (await download(original,{headers:{Range:'bytes=0-1'}})).text(),'ok');
    assert.deepEqual(calls,['wanwu321.com',...(['foreign','noProbe'].includes(mock)?[]:['files.wanwu123.cn']),'download.wanwu321.com']);
  }
});
test('cancellation does not retry on another network',async()=>{
  const c=new AbortController();
  let count=0;
  const download=createRegionalDownload(async value=>{
    if(new URL(value).hostname==='wanwu321.com')return region();
    count++; c.abort(); throw Error();
  });
  await assert.rejects(download(original,{signal:c.signal}),{name:'AbortError'});
  assert.equal(count,1);
});

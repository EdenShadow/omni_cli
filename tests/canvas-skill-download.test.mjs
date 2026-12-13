import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mainlandOrigin} from '../lib/shared/mainland-upload.mjs';
import {downloadResponse} from '../bundled-skills/wanwu-canvas/scripts/asset-download.mjs';

const original='https://download.wanwu321.com/work/folders/canvases/c/file%20a?sign=bad%2Bfake';
const cn=original.replace('download.wanwu321.com','files.wanwu123.cn');
const protectedUrl='https://host.invalid/auth';
test('CLI uses a public CN probe only for a signed legacy canvas URL and can fall back to the scoped ticket',async()=>{
  const calls=[];
  const reply=await downloadResponse({url:protectedUrl,cdn:{url:original}},true,async(url,opts)=>{
    assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');
    if(url.includes('/api/client-updates/')){
      assert.ok(!url.includes('sign='));
      return new Response('',{headers:{'x-wanwu-region':'CN'}});
    }
    calls.push(url);
    return new Response('',{status:url===protectedUrl?200:502});
  });
  assert.deepEqual(calls,[cn,original,protectedUrl]);assert.ok(reply.ok);
});

test('CLI never rewrites a COS hostname and respects disabled or unavailable CDN',async()=>{
  const cos=mainlandOrigin+'/work/folders/canvases/f?q-signature=fake',calls=[];
  const fetcher=async url=>{calls.push(url);return new Response('ok');};
  await downloadResponse({url:protectedUrl,cdn:{url:cos}},true,fetcher);
  await downloadResponse({url:protectedUrl,cdn:{url:original}},false,fetcher);
  await downloadResponse({url:protectedUrl},true,fetcher);
  await downloadResponse({url:protectedUrl,cdn:{url:original,expiresAt:1}},true,fetcher);
  await downloadResponse({url:protectedUrl,cdn:{url:'https://untrusted.invalid/work/folders/canvases/f?sign=fake'}},true,fetcher);
  await downloadResponse({url:protectedUrl,cdn:{url:original.replace('/canvases/','/history/')}},true,fetcher);
  assert.deepEqual(calls,[cos,protectedUrl,protectedUrl,protectedUrl,protectedUrl,protectedUrl]);
});

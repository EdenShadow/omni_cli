import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {uploadRecord,hkOrigin,mainlandOrigin} from '../lib/shared/mainland-upload.mjs';
import {routeFor} from '../lib/desktop/preferred-route.mjs';

test('regional folder part follows the reserved HK grant and rejects changed hosts and prefixes',async()=>{
 const id=randomUUID(),upload={id,cloudOnly:true,regionalUpload:true,region:'hk',size:3,received:0};
 const url=hkOrigin+'/chat/files/incoming/'+id+'/0?uploadId=test&partNumber=1&q-signature=mock';
 let sent=0;
 const send=async target=>{
  assert.equal(routeFor(target),'storage');
  assert.equal(target.href,url);sent++;
  return new Response(null);
 };
 const run=grant=>uploadRecord(upload,new Uint8Array(3),async(method,body)=>{
  assert.equal(method,'PUT');assert.equal(body.data,undefined);
  return body.cn==='prepare'?{url:grant}:{ready:true};
 },async()=>({md5:'AAAAAAAAAAAAAAAAAAAAAA=='}),send);
 assert.deepEqual(await run(url),{ready:true});
 await assert.rejects(run(url.replace(hkOrigin+'/chat/files',mainlandOrigin)),{status:403});
 await assert.rejects(run(url.replace('/chat/files/','/work/folders/')),{status:403});
 assert.equal(sent,1);
});

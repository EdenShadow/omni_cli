import test from 'node:test';
import assert from 'node:assert/strict';
import {NativeChatEncryption} from '../lib/desktop/chat-encryption.mjs';
import {CHAT_FILE_RECORD,fileSecret,encryptFileRecord} from '../lib/shared/chat-file-crypto.mjs';
import {mainlandOrigin,signedRangeReader,readRecordResponse} from '../lib/shared/mainland-upload.mjs';

const download={url:mainlandOrigin+'/chat/files/test/object?q-signature=test'};
test('native encrypted download accepts an intact single record and authenticates the tag',async t=>{
 const plain=crypto.getRandomValues(new Uint8Array(1958));
 const meta=fileSecret({name:'test.csv',size:plain.length});
 const cipher=await encryptFileRecord(meta,0,plain);
 const previous=globalThis.fetch;
 t.after(()=>{globalThis.fetch=previous;});
 globalThis.fetch=async(url,init)=>{
  assert.equal(url.href,download.url);
  assert.equal(init.headers.Range,undefined);
  assert.equal(init.credentials,'omit');
  assert.equal(init.redirect,'error');
  return new Response(cipher,{status:200});
 };
 const client=new NativeChatEncryption({request:async()=>({download})});
 const read=await client.attachmentRecords({cloudOnly:true,size:cipher.length},'/test',meta);
 assert.deepEqual(await read(0,0),plain);
 cipher[cipher.length-1]^=1;
 await assert.rejects(read(0,0),{name:'OperationError'});
});

test('large objects require an exact 206 even for their small final record',async()=>{
 const size=CHAT_FILE_RECORD+2;
 const read=signedRangeReader(size,async()=>download,async(_,init)=>{
  assert.equal(init.headers.Range,'bytes='+CHAT_FILE_RECORD+'-'+(size-1));
  return new Response('ok',{status:206,headers:{'Content-Range':'bytes '+CHAT_FILE_RECORD+'-'+(size-1)+'/'+size}});
 });
 assert.deepEqual(await read(CHAT_FILE_RECORD,size-1),new TextEncoder().encode('ok'));
 await assert.rejects(read(0,size-1),/Invalid attachment range/);
 await assert.rejects(readRecordResponse(new Response('ok'),size,CHAT_FILE_RECORD,size-1),/Invalid attachment response/);
});

test('a complete 206 is accepted but mislabeled, truncated or oversized bodies fail',async()=>{
 const partial=range=>new Response('ok',{status:206,headers:{'Content-Range':range}});
 const read=response=>readRecordResponse(response,2,0,1);
 assert.equal((await read(partial('bytes 0-1/2'))).length,2);
 await assert.rejects(read(partial('bytes 0-1/3')),/Invalid/);
 await assert.rejects(read(new Response('ok',{headers:{'Content-Length':'3'}})),/Invalid/);
 await assert.rejects(read(new Response('o')),/Truncated/);
 await assert.rejects(read(new Response('too long')),/Oversized/);
});

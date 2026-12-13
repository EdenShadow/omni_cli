import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {openFiles,closeFiles,uploadDirectAsset} from '../bundled-skills/wanwu-canvas/scripts/transport.mjs';
test('CLI streams byte-identical media directly; handle remains usable and completed retry uploads nothing',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'wanwu-direct-cli-')),bytes=Buffer.alloc(2*1024*1024,37),context=path.join(dir,'context.json'),file=path.join(dir,'media.mp4');writeFileSync(context,'{}');writeFileSync(file,bytes);
 let puts=0,result,meta;const server=createServer(async(req,res)=>{puts++;const chunks=[];for await(const b of req)chunks.push(b);assert.deepEqual(Buffer.concat(chunks),bytes);assert.equal(req.headers['content-md5'],createHash('md5').update(bytes).digest('base64'));res.end();});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const items=await openFiles([file],context,10*1024*1024),requestId=randomUUID(),request=async b=>{if(b.action==='canvas-direct-begin'){meta=b.body;return result?{file:result}:{supported:true,upload:{url:`http://127.0.0.1:${server.address().port}/`,headers:{'Content-MD5':meta.md5}}};}assert.equal(b.action,'canvas-direct-finish');return result={id:randomUUID()};};
 try{const one=await uploadDirectAsset(request,randomUUID(),items[0],requestId);assert.equal(meta.sha256,createHash('sha256').update(bytes).digest('hex'));assert.equal((await items[0].file.stat()).size,bytes.length);const two=await uploadDirectAsset(request,randomUUID(),items[0],requestId);assert.equal(one.id,two.id);assert.equal(puts,1);}finally{await closeFiles(items);await new Promise(r=>server.close(r));rmSync(dir,{force:true,recursive:true});}
});

test('CLI upload uses a server-verified fallback only after an eligible PUT failure, never after lost finish',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'ww-asset-')),bytes=Buffer.alloc(133000,24);
 const context=path.join(dir,'context.json'),file=path.join(dir,'image.png');
 writeFileSync(context,'{}');writeFileSync(file,bytes);
 const items=await openFiles([file],context,1024*1024),canvasId=randomUUID(),requestId=randomUUID(),uploadId=randomUUID();
 const original=globalThis.fetch;
 t.after(async()=>{globalThis.fetch=original;await closeFiles(items);rmSync(dir,{recursive:true,force:true});});
 let allowed=true,loseFinish=false,expire=false,puts=0,received=0,finished=0,deletes=0;
 const sha256=createHash('sha256').update(bytes).digest('hex');
 const request=async msg=>{
   if(msg.action==='canvas-direct-begin'){
     assert.equal(msg.body.requestId,requestId);
     return {supported:true,supportsFallback:allowed,upload:{url:'https://cos.invalid/staging',expiresAt:Date.now()+(expire?-1:300000)}};
   }
   if(msg.action==='canvas-direct-finish'){
     finished++;
     assert.equal(msg.body.requestId,requestId);
     if(loseFinish)throw Error('lost finish');
     assert.equal(msg.body.uploadId,uploadId);
     assert.equal(received,bytes.length);
     return {id:'ok'};
   }
   assert.equal(msg.action,'canvas-upload');
   if(msg.method==='POST'){assert.equal(msg.body.name,'image.png');received=0;return {id:uploadId,received};}
   if(msg.method==='DELETE'){deletes++;return {};}
   assert.equal(msg.method,'PUT');assert.equal(msg.uploadId,uploadId);
   const part=Buffer.from(msg.body.data,'base64');
   assert.equal(msg.body.offset,received);assert.deepEqual(part,bytes.subarray(received,received+part.length));
   received+=part.length;return {received,sha256};
 };
 globalThis.fetch=async(url,init)=>{
   puts++;assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');
   return new Response('',{status:loseFinish?200:503});
 };
 const send=()=>uploadDirectAsset(request,canvasId,items[0],requestId);
 assert.deepEqual(await send(),{id:'ok'});assert.equal(deletes,0);
 received=0;loseFinish=true;
 await assert.rejects(send(),/lost finish/);assert.equal(received,0);assert.equal(finished,2);
 allowed=false;loseFinish=false;
 await assert.rejects(send(),/Cloud upload failed/);assert.equal(received,0);
 expire=true;
 await assert.rejects(send(),/expired/);assert.equal(puts,3);
});

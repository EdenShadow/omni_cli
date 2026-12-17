import {putCloudPart} from './cloud-part.mjs';
import {Readable} from 'node:stream';
import path from 'node:path';
import {homedir} from 'node:os';
import {constants} from 'node:fs';
import {open,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const CHUNK=32*1024; // Base64 plus JSON stays below old clients' 64 KiB local limit.
const stamp=s=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':');
export async function openFiles(paths,contextFile,maxBytes,oversizeHint=''){
 const contextPath=await realpath(contextFile),privateRoot=path.dirname(path.dirname(contextPath)),handles=[];
 try{
  for(const selected of paths){
   if(!path.isAbsolute(selected))throw Error('请使用文件的绝对路径 / Use an absolute file path');
   const canonical=await realpath(selected),runtimeRoot=await realpath(process.env.WANWU_RUNTIME_DIR||path.join(homedir(),'.wanwu','runtime')).catch(()=>null);
   if(runtimeRoot&&(canonical===runtimeRoot||canonical.startsWith(runtimeRoot+path.sep)))throw Error('不能发送运行时授权文件 / Runtime credentials cannot be shared');
   if(canonical===contextPath||(path.basename(path.dirname(contextPath))==='skill-contexts'&&(canonical===privateRoot||canonical.startsWith(privateRoot+path.sep))))throw Error('不能发送万物应用的私有数据 / App-private files cannot be shared');
   const file=await open(selected,constants.O_RDONLY|constants.O_NOFOLLOW);handles.push({file});
   const stat=await file.stat();if(!stat.isFile())throw Error('请选择文件；文件夹请先压缩 / Select a file; zip folders first');
   if(stat.size>maxBytes)throw Error(`文件过大，最多 ${maxBytes/1024/1024} MB / File is too large${oversizeHint}`);
   Object.assign(handles.at(-1),{name:path.basename(selected),size:stat.size,stamp:stamp(stat)});
  }
  return handles;
 }catch(e){await closeFiles(handles);throw e;}
}
export const closeFiles=handles=>Promise.allSettled(handles.map(h=>h.file.close()));
// Older desktop runtimes cap each local request at about 1 MiB. Stage larger
// batches privately, then send a single atomic commit with the original request ID.
export async function commitStateBatch(request,canvasId,batch){
 const bytes=Buffer.from(JSON.stringify(batch));
 if(bytes.length>10*1024*1024)throw Object.assign(Error('批量更新最多 10 MiB / Update batch exceeds 10 MiB'),{status:413});
 if(bytes.length<=1024*1024)return request({...batch,action:'canvas-state-update',canvasId});
 const transfer=(method,body,uploadId)=>request({action:'canvas-upload',method,body,uploadId});
 const {id}=await transfer('POST',{name:'canvas-update.json',mime:'application/json',size:bytes.length});
 try{
  const chunkSize=512*1024;
  let progress;
  for(let offset=0;offset<bytes.length;offset+=chunkSize){
   progress=await transfer('PUT',{offset,data:bytes.subarray(offset,offset+chunkSize).toString('base64')},id);
  }
  if(progress.sha256!==createHash('sha256').update(bytes).digest('hex'))throw Error('画布更新传输校验失败 / Canvas batch checksum mismatch');
  return await request({action:'canvas-state-update-upload',canvasId,uploadId:id,requestId:batch.requestId});
 }finally{
  await transfer('DELETE',undefined,id).catch(()=>{}); // The temporary upload also expires server-side.
 }
}
export async function fileSha256(item){
 const hash=createHash('sha256'),buffer=Buffer.alloc(CHUNK);
 let offset=0;
 while(offset<item.size){const {bytesRead}=await item.file.read(buffer,0,Math.min(buffer.length,item.size-offset),offset);if(!bytesRead)throw Error('文件在读取时已改变 / File changed while reading');hash.update(buffer.subarray(0,bytesRead));offset+=bytesRead;}
 const sha=hash.digest('hex');if(stamp(await item.file.stat())!==item.stamp)throw Error('文件已改变，请重试 / File changed; retry');
 return sha;
}
export async function upload(request,action,item,onCreated,sha256){
 const sha=item.content?createHash('sha256').update(item.content).digest('hex'):sha256??await fileSha256(item),buffer=Buffer.alloc(CHUNK);
 let progress=await request({action,method:'POST',body:{regionalUpload:true,name:item.name,mime:item.mime||(['board-upload','scene-upload'].includes(action)?'application/json':'application/octet-stream'),size:item.size,purpose:item.purpose||'file'}});
 const partBuffer=progress.cloudOnly?Buffer.alloc(Math.min(4194304,item.size)):buffer;
 const id=progress.id;onCreated(id);let failures=0;
 while(progress.received<item.size){
  const offset=progress.received;const buffer=partBuffer,wanted=Math.min(buffer.length,item.size-offset);let read=0;
  if(item.content)read=item.content.copy(buffer,0,offset,offset+wanted);
  while(read<wanted){const {bytesRead}=await item.file.read(buffer,read,wanted-read,offset+read);if(!bytesRead)throw Error('文件已改变 / File changed');read+=bytesRead;}
  try{progress=progress.cloudOnly?await putCloudPart(progress,buffer.subarray(0,wanted),sha,body=>request({action,method:'PUT',uploadId:id,body})):await request({action,method:'PUT',uploadId:id,body:{offset,data:buffer.subarray(0,wanted).toString('base64')}});failures=0;}
  catch(e){if(++failures>3||[403,404,413].includes(e.status))throw e;progress=await request({action,method:'GET',uploadId:id});}
 }
 if(progress.sha256!==sha||stamp(await item.file.stat())!==item.stamp)throw Error('文件校验失败 / File verification failed');
 return id;
}

export async function uploadDirectAsset(request,canvasId,item,requestId){
 const sha=createHash('sha256'),md5=createHash('md5'),buffer=Buffer.alloc(1024*1024);
 let offset=0;
 while(offset<item.size){const {bytesRead}=await item.file.read(buffer,0,Math.min(buffer.length,item.size-offset),offset);if(!bytesRead)throw Error('File changed while reading');const bytes=buffer.subarray(0,bytesRead);sha.update(bytes);md5.update(bytes);offset+=bytesRead;}
 if(stamp(await item.file.stat())!==item.stamp)throw Error('File changed while reading');
 const sha256=sha.digest('hex');
 let plan;
 try{plan=await request({action:'canvas-direct-begin',canvasId,body:{requestId,name:item.name,size:item.size,sha256,md5:md5.digest('base64')}});}
 catch(e){if(e.status===400&&/Unknown canvas command/.test(e.message))return null;throw e;}
 if(plan.file)return plan.file;
 if(!plan.supported)return null;
 let failure;
 const body=item.size?Readable.from((async function*(){
  let offset=0;
  while(offset<item.size){const buffer=Buffer.alloc(Math.min(256*1024,item.size-offset)),{bytesRead}=await item.file.read(buffer,0,buffer.length,offset);if(!bytesRead)throw Error('File changed during upload');offset+=bytesRead;yield buffer.subarray(0,bytesRead);}
 })()):Buffer.alloc(0);
 try{
  const remaining=Number.isFinite(plan.upload.expiresAt)?plan.upload.expiresAt-Date.now()-15000:Infinity;
  if(remaining<=0)throw Error('Upload authorization expired');
  const response=await fetch(plan.upload.url,{method:'PUT',redirect:'error',credentials:'omit',headers:{...plan.upload.headers,'Content-Length':String(item.size)},body,duplex:'half',signal:AbortSignal.timeout(Math.min(30*60*1000,remaining))});
  await response.body?.cancel();
  if(!response.ok)throw Error('Cloud upload failed ('+response.status+')');
 }catch(error){failure=error;}
 finally{if(item.size)body.destroy();}
 if(stamp(await item.file.stat())!==item.stamp)throw Error('File changed during upload');
 // Only retry a failed PUT with the original reserved ID. A lost finish
 // response must never start a new attachment or a second write.
 if(!failure)return request({action:'canvas-direct-finish',canvasId,body:{requestId}});
 if(plan.supportsFallback!==true)throw failure;
 let uploadId;
 try{
  await upload(request,'canvas-upload',item,id=>{uploadId=id;},sha256);
  return await request({action:'canvas-direct-finish',canvasId,body:{requestId,uploadId}});
 }catch(error){
  if(uploadId)await request({action:'canvas-upload',method:'DELETE',uploadId}).catch(()=>{});
  throw error;
 }
}

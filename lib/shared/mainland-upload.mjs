import {CHAT_FILE_RECORD} from './chat-file-crypto.mjs';
import {b64} from './chat-crypto.mjs';
export const mainlandOrigin='https://wanwu-files-cn-1465647384.cos.ap-guangzhou.myqcloud.com';
export const hkOrigin='https://wanwu-1465647384.cos.ap-hongkong.myqcloud.com';

export const acceleratedOrigin='https://wanwu-files-cn-1465647384.cos.accelerate.myqcloud.com';
// The optional second grant must address the same private Guangzhou object.
export function acceleratedRead(delivery){
 if(!delivery?.acceleratedUrl)return;
 try{
  const direct=new URL(delivery.url),fast=new URL(delivery.acceleratedUrl);
  if(direct.origin===mainlandOrigin&&fast.origin===acceleratedOrigin&&direct.pathname===fast.pathname&&
     !fast.username&&!fast.password&&!fast.hash&&fast.searchParams.get('q-signature'))return fast;
 }catch{/* Fall back to the original grant. */}
}

// Only metadata goes to the API once a storage upload has been negotiated.
// On a lost acknowledgement, reconcile the cursor before repeating a PUT.
export async function uploadRecord(upload,bytes,request,digests,send=fetch){
 const offset=upload.received;
 if(!upload.cloudOnly&&!upload.cnDirect){
  const data=typeof Buffer!=='undefined'?Buffer.from(bytes).toString('base64'):b64(bytes);
  return request('PUT',{offset,data});
 }
 const {md5,sha256}=await digests(bytes);
 const part={offset,size:bytes.length,md5,sha256,...(upload.cloudOnly&&upload.fileSha256?{fileSha256:upload.fileSha256}:{})};
 let uncertain=false;
 for(let attempt=0;;attempt++){
  try{
   if(uncertain){
    const current=await request('GET');
    if(current.received===offset+bytes.length&&current.lastPart===sha256)return current;
    if(current.received!==offset)throw Object.assign(Error('Upload changed'),{status:409});
   }
   const grant=!attempt&&!offset&&upload.size===bytes.length&&upload.initialUrl?{url:upload.initialUrl}:await request('PUT',{...part,cn:'prepare',...(attempt&&upload.cloudOnly?{recover:true}:{})});
   if(!grant.finishOnly){
    const url=new URL(grant.url);
    const regional=upload.cloudOnly&&upload.regionalUpload===true;
    if(regional&&url.origin!==({cn:mainlandOrigin,hk:hkOrigin})[upload.region])
     throw Object.assign(Error('Upload region changed'),{status:403});
    const expected=upload.cloudOnly?(url.origin===hkOrigin?(regional?'/chat/files':'/work/folders'):'')+'/incoming/'+upload.id+'/0':'/incoming/'+upload.id+'/'+offset;
    const single=upload.cloudOnly&&upload.singlePut===true;
    if((url.origin!==mainlandOrigin&&!(upload.cloudOnly&&url.origin===hkOrigin))||url.username||url.password||url.hash||
       url.pathname!==expected||!url.searchParams.get('q-signature')||
       (single&&((!regional&&url.origin!==mainlandOrigin)||offset!==0||bytes.length!==upload.size||bytes.length>4194304||
         url.searchParams.has('uploadId')||url.searchParams.has('partNumber')))||
       (upload.cloudOnly&&!single&&(!url.searchParams.get('uploadId')||Number(url.searchParams.get('partNumber'))!==1+offset/4194304)))
      throw Object.assign(Error('Invalid upload destination'),{status:403});
    uncertain=true;
    const response=await send(url,{method:'PUT',body:bytes,credentials:'omit',redirect:'error',
      referrerPolicy:'no-referrer',headers:{'Content-MD5':md5,'Content-Type':'application/octet-stream'},signal:AbortSignal.timeout(300000)});
    await response.body?.cancel();
    if(!response.ok)throw Error('Upload interrupted');
   }
   uncertain=true;
   return await request('PUT',{...part,cn:'finish'});
  }catch(error){
   if([400,401,403,404,410,413,422,426,429].includes(error.status)||error.name==='AbortError')throw error;
   if(error.status===409&&!uncertain)throw error;
   if(attempt>=(upload.cloudOnly?4:2))throw error;
   await new Promise(resolve=>setTimeout(resolve,250*2**attempt));
  }
 }
}

// Only skip Range for a complete, single encrypted record. Never buffer a
// full large object if an edge drops Range or replies with an HTML error.
export function recordHeaders(size,start,end){
 return start===0&&end===size-1&&size<=CHAT_FILE_RECORD?{}:{Range:'bytes='+start+'-'+end};
}
export async function readRecordResponse(response,size,start,end){
 const length=end-start+1,range=response.headers.get('content-range'),declared=response.headers.get('content-length');
 const valid=response.status===206?range==='bytes '+start+'-'+end+'/'+size:
  response.status===200&&!range&&!recordHeaders(size,start,end).Range;
 if(!valid||!response.body||(declared!==null&&Number(declared)!==length)){
  await response.body?.cancel();
  throw Object.assign(Error('Invalid attachment response'),{status:response.status});
 }
 const bytes=new Uint8Array(length),reader=response.body.getReader();
 let offset=0;
 try{
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   if(value.length>length-offset)throw Error('Oversized attachment record');
   bytes.set(value,offset);offset+=value.length;
  }
 }finally{await reader.cancel().catch(()=>{});}
 if(offset!==length)throw Error('Truncated attachment');
 return bytes;
}

// A grant is scoped by the server. Never forward API cookies to storage, or
// accept an arbitrary redirect in a private attachment download.
export function signedRangeReader(size,grant,send=fetch){
 let delivery;
 return async(start,end)=>{
  if(!Number.isSafeInteger(size)||end-start>=CHAT_FILE_RECORD||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=size)throw Error('Invalid attachment range');
  for(let attempt=0;attempt<3;attempt++){
   try{
   if(!delivery||delivery.expiresAt<=Date.now()+10000)delivery=await grant();
   const url=new URL(delivery.url);
   const cos=[mainlandOrigin,hkOrigin].includes(url.origin)&&url.searchParams.has('q-signature');
   const cdn=['https://download.wanwu321.com','https://files.wanwu123.cn'].includes(url.origin)&&url.searchParams.has('sign');
   if((!cos&&!cdn)||url.username||url.password||url.hash||!/^\/(?:work\/folders|chat\/files)\//.test(url.pathname))
    throw Object.assign(Error('Invalid attachment URL'),{status:403});
   const response=await send((!attempt&&acceleratedRead(delivery))||url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    headers:recordHeaders(size,start,end),signal:AbortSignal.timeout(90000)});
   return await readRecordResponse(response,size,start,end);
   }catch(error){
    if(!attempt&&(error.status===403||acceleratedRead(delivery))){delivery=null;continue;}
    if(attempt===2||error.name==='AbortError'||(error.status&&error.status<500))throw error;
    delivery=null;
    await new Promise(resolve=>setTimeout(resolve,300*(attempt+1)));
   }
  }
  throw Error('Attachment unavailable');
 };
}

import {b64} from './chat-crypto.mjs';
// Shared by renderer, native folders and device uploads. Never forward login
// headers to object storage or follow redirects with an attachment body.
export const mainlandOrigin='https://wanwu-files-cn-1465647384.cos.ap-guangzhou.myqcloud.com';
export async function uploadRecord(upload,bytes,request,digests,send=fetch){
  const offset=upload.received;
  const fallback=async()=>{
    const data=typeof Buffer!=='undefined'?Buffer.from(bytes).toString('base64'):b64(bytes);
    return request('PUT',{offset,data});
  };
  if(!upload.cnDirect||!bytes.length)return fallback();
  const {md5,sha256}=await digests(bytes);
  const part={offset,size:bytes.length,md5,sha256};
  let finishing=false;
  try{
    const initial=offset===0 && upload.size===bytes.length && upload.initialUrl;
    const url=new URL(initial || (await request('PUT',{...part,cn:'prepare'})).url);
    if(url.origin!==mainlandOrigin||url.username||url.password||url.hash||
       url.pathname!=='/incoming/'+upload.id+'/'+offset||!url.searchParams.has('q-signature'))
      throw Error('Invalid upload destination');
    const response=await send(url,{method:'PUT',body:bytes,credentials:'omit',redirect:'error',
      referrerPolicy:'no-referrer',headers:{'Content-MD5':md5,'Content-Type':'application/octet-stream'},
      signal:AbortSignal.timeout(90000)});
    await response.body?.cancel();
    if(!response.ok)throw Error('Upload interrupted');
    finishing=true;
    return await request('PUT',{...part,cn:'finish'});
  }catch(error){
    if([401,403,404,409,413,422,429].includes(error.status))throw error;
    // After a lost completion receipt, never write that offset twice.
    if(finishing){
      const current=await request('GET');
      if(current.received===offset+bytes.length&&current.lastPart===sha256)return current;
      if(current.received!==offset)throw error;
    }
    return {...await fallback(),cnDirect:false};
  }
}

import {canvasRegion} from '../shared/canvas-delivery.mjs';
import {mainlandOrigin,hkOrigin,acceleratedRead} from '../shared/mainland-upload.mjs';
import {createHash} from 'node:crypto';
export function validateCdnUrl(value){
  const url=new URL(value);
  if(url.origin!=='https://download.wanwu321.com'||url.username||url.password||url.hash||!url.searchParams.has('sign'))throw Error('Invalid CDN download URL');
  return url;
}
// Only probe the public resolver. No user tokens, private paths or URLs are sent to it.
const regionProbe='https://wanwu321.com/api/client-updates/download?file=stable-mac-arm64.json';
export function createMainlandProbe(request) {
  return canvasRegion(async()=>{
      const response=await request(regionProbe,{redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(2000)});
      await response.body?.cancel();
      return response.ok && response.headers.get('x-wanwu-region')==='CN';
  });
}
export function createRegionalDownload(request,mainland=createMainlandProbe(request)) {
  return async (url,options={})=>{
    const original=validateCdnUrl(url);
    const useEdge=await mainland();
    options.signal?.throwIfAborted();
    const init={...options,redirect:'error',credentials:'omit'};
    if (useEdge) {
      const edge=new URL(original);
      edge.hostname='files.wanwu123.cn';
      // Limit time to first headers only. A successful large transfer can run longer.
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),5000);
      try {
        const signal=options.signal?AbortSignal.any([options.signal,controller.signal]):controller.signal;
        const response=await request(edge,{...init,signal});
        if (response.status===(options.headers?.Range?206:200)) return response;
        await response.body?.cancel();
      } catch {
        options.signal?.throwIfAborted();
      } finally { clearTimeout(timer); }
    }
    return request(original,init);
  };
}
export const isMainland=createMainlandProbe((url,options)=>fetch(url,options));
export const regionalDownload=createRegionalDownload((url,options)=>fetch(url,options),isMainland);
export async function readCdn(delivery,{mainlandAttachment=false,maxBytes=24*1024*1024,sha256,size,write,cancelled=()=>{},fetcher=regionalDownload,signal}={}){
  const target=new URL(delivery.url);
  const direct=mainlandAttachment&&[mainlandOrigin,hkOrigin].includes(target.origin)&&!target.username&&!target.password&&!target.hash&&
    target.pathname.startsWith('/work/folders/')&&target.searchParams.has('q-signature');
  const url=direct?target:validateCdnUrl(delivery.url),controller=new AbortController();
  if(direct)fetcher=fetch;
  let count=0;const chunks=[],hash=createHash('sha256');
  const timeout=setTimeout(()=>controller.abort(),30*60*1000);
  try{
    cancelled();
    const init={redirect:'error',credentials:'omit',signal:signal?AbortSignal.any([controller.signal,signal]):controller.signal};
    const fast=direct&&acceleratedRead(delivery);
    let response;
    if(fast){
      const first=new AbortController(),timer=setTimeout(()=>first.abort(),5000);
      try{
        response=await fetcher(fast,{...init,signal:AbortSignal.any([init.signal,first.signal])});
        if(response.status!==200){await response.body?.cancel();response=null;}
      }catch{init.signal.throwIfAborted();}finally{clearTimeout(timer);}
    }
    response??=await fetcher(url,init);
    if(response.status!==200)throw Error('CDN 下载暂不可用，请重试 / CDN download unavailable. Retry.');
    const reader=response.body.getReader();
    try{while(true){cancelled();const idle=setTimeout(()=>controller.abort(),45000);let result;try{result=await reader.read();}finally{clearTimeout(idle);}if(result.done)break;
      count+=result.value.length;if(count>maxBytes||(size!==undefined&&count>size))throw Error('Download too large');hash.update(result.value);if(write)await write(result.value,count);else chunks.push(result.value);
    }}finally{await reader.cancel().catch(()=>{});}
    cancelled();if(size!==undefined&&count!==size||sha256&&hash.digest('hex')!==sha256)throw Error('下载文件校验失败 / Download integrity check failed');
    return write?count:Buffer.concat(chunks);
  }finally{clearTimeout(timeout);controller.abort();}
}

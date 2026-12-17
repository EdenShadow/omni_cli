import {privateLanIp} from '../shared/nas-lan-address.mjs';

const business=new Set(['43-154-101-190.sslip.io','wanwu321.com','www.wanwu321.com','wanwu123.cn','www.wanwu123.cn']);
export const domesticCos='wanwu-files-cn-1465647384.cos.ap-guangzhou.myqcloud.com';
export const domesticCdn='files.wanwu123.cn';
export function routeFor(input,endpoint){
 const url=new URL(input);
 if(!['http:','https:','ws:','wss:'].includes(url.protocol)||url.username||url.password)return 'system';
 if(privateLanIp(url.hostname)&&/^\/transfer\/[a-f0-9]{64}\/\d+$/.test(url.pathname))return 'lan';
 if(endpoint){
  const origin=new URL(endpoint);
  if(url.host===origin.host&&url.protocol.replace(/^ws/,'http')===origin.protocol)return 'business';
 }
 if(url.port||!['https:','wss:'].includes(url.protocol))return 'system';
 if(business.has(url.hostname))return 'business';
 return [domesticCos,domesticCdn,'wanwu-1465647384.cos.ap-hongkong.myqcloud.com','download.wanwu321.com','wanwu-files-cn-1465647384.cos.accelerate.myqcloud.com'].includes(url.hostname)?'storage':'system';
}
// Retry writes only when no request bytes could have reached the server.
// In particular, never replay a POST on reset, timeout or an HTTP failure.
export function preconnectFailure(e){
 return ['ECONNREFUSED','ENOTFOUND','EAI_AGAIN','EHOSTUNREACH','ENETUNREACH','UND_ERR_CONNECT_TIMEOUT'].includes(e?.cause?.code??e?.code)
   || /net::ERR_(?:NAME_NOT_RESOLVED|CONNECTION_REFUSED|ADDRESS_UNREACHABLE|CONNECTION_TIMED_OUT)\b/.test(e?.message);
}
export function routedFetch({direct,system,endpoint,hasProxy,timeout=4500}){
 return async(input,init={})=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  const kind=routeFor(url,endpoint?.());
  if(kind==='system')return system(input,init);
  if(kind==='lan')return direct(input,init);
  const signal=init.signal??input.signal;
  signal?.throwIfAborted();
  const read=['GET','HEAD','OPTIONS'].includes((init.method??input.method??'GET').toUpperCase());
  const deadline=new AbortController();
  // A relay read legitimately waits for the source computer. Do not start
  // duplicate history requests or consume a second one-time ticket.
  const limit=read&&!/\/history$/.test(new URL(url).pathname);
  const timer=limit?setTimeout(async()=>{
   try{if(await hasProxy(url))deadline.abort();}catch{/* Keep the direct request. */}
  },timeout):undefined;
  try{
   return await direct(input,limit?{...init,signal:signal?AbortSignal.any([signal,deadline.signal]):deadline.signal}:init);
  }catch(error){
   signal?.throwIfAborted();
   if(!read&&(!preconnectFailure(error)||init.body?.getReader||input.body))throw error;
   if(!deadline.signal.aborted&&!preconnectFailure(error)&&
      !/net::ERR_(?:CONNECTION_(?:RESET|CLOSED|FAILED)|TIMED_OUT|NETWORK_CHANGED)\b/.test(error.message)&&
      !['ECONNRESET','ETIMEDOUT','UND_ERR_SOCKET'].includes(error.cause?.code??error.code))throw error;
   if(!await hasProxy(url))throw error;
   signal?.throwIfAborted();
   return system(input,init);
  }finally{clearTimeout(timer);}
 };
}

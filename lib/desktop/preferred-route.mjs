import {privateLanIp} from '../shared/nas-lan-address.mjs';

export const domesticCos='wanwu-files-cn-1465647384.cos.ap-guangzhou.myqcloud.com';
export const domesticCdn='files.wanwu123.cn';
// Never send a local NAS media or file transfer ticket to a public proxy.
// No business, cloud storage or third-party host overrides the system rules.
export function routeFor(input){
 const url=new URL(input);
 if(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash&&
    privateLanIp(url.hostname)&&/^\/(?:transfer\/[a-f0-9]{64}\/\d+|nas\/[a-f0-9]{64})$/.test(url.pathname))return 'lan';
 return 'system';
}
export function routedFetch({direct,system}){
 return (input,init)=>{
  const url=typeof input==='string'||input instanceof URL?input:input.url;
  return (routeFor(url)==='lan'?direct:system)(input,init);
 };
}

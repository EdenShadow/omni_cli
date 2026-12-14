import {Agent,ProxyAgent} from 'undici';
import {getProxyForUrl} from 'proxy-from-env';
import {installSystemNetwork} from '../lib/desktop/system-network.mjs';
import {networkEndpoint} from './api.mjs';

// The headless process has no Chromium PAC service. Preserve standard
// environment exceptions and don't alter the environment of child runtimes.
export function installCliNetwork(){
 const fetcher=globalThis.fetch;
 const direct=new Agent({connect:{timeout:3500}});
 const proxies=new Map();
 const proxyFor=value=>getProxyForUrl(String(value).replace(/^ws/,'http'));
 const net={fetch(input,options){
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  const proxy=proxyFor(url);
  if(proxy&&!proxies.has(proxy))proxies.set(proxy,new ProxyAgent(proxy));
  return fetcher(input,{...options,dispatcher:proxy?proxies.get(proxy):direct});
 }};
 const restore=installSystemNetwork({net,proxyFor,endpoint:networkEndpoint,
  directSession:{fetch:(input,options)=>fetcher(input,{...options,dispatcher:direct})}});
 return async()=>{restore();await Promise.all([direct,...proxies.values()].map(agent=>agent.close()));};
}

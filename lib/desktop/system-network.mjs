import {once} from 'node:events';
import {pipeline} from 'node:stream/promises';
import {routeFor,routedFetch} from './preferred-route.mjs';
import http from 'node:http';
import https from 'node:https';
import {ProxyAgent} from 'proxy-agent';
import {WebSocket as NodeWebSocket} from 'ws';
let systemAgent;
export class WebSocket extends NodeWebSocket {
 constructor(url,protocols,options){
  if(protocols&&typeof protocols==='object'&&!Array.isArray(protocols)){options=protocols;protocols=undefined;}
  super(url,protocols,{...(systemAgent?{agent:systemAgent}:{}),...options});
 }
}

// Chromium returns PAC results, including DIRECT and local-network exceptions.
export function proxyUrl(result){
 for(const rule of String(result).split(';')){
  const [kind,address]=rule.trim().split(/\s+/);
  if(kind==='DIRECT')return '';
  const scheme={PROXY:'http',HTTPS:'https',SOCKS:'socks5h',SOCKS5:'socks5h',SOCKS4:'socks4a'}[kind];
  if(scheme&&address)return `${scheme}://${address}`;
 }
 throw Error('System proxy did not provide a supported route');
}
// Native streaming uploads require an exact Content-Length. Resolve the agent at
// send time, even for queues created before app.whenReady(). Never follow a
// redirect or replay a range here. The caller reconciles ambiguous responses.
export async function streamPut(url,{headers,body,signal}){
 signal?.throwIfAborted();
 if(!systemAgent)throw Error('System network is not ready');
 const request=https.request(url,{method:'PUT',agent:systemAgent,headers,signal});
 try{
  const [[response]]=await Promise.all([once(request,'response',{signal}),pipeline(body,request,{signal})]);
  // Reuse the selected route's socket for empty acknowledgments, without
  // buffering arbitrary error pages or holding the upload open for a body.
  if(response.headers['content-length']==='0')response.resume();
  else response.destroy();
  return {status:response.statusCode};
 }catch(error){
  request.destroy();
  throw error;
 }
}
export function installSystemNetwork({net,session,directSession,target=globalThis,httpModule=http,httpsModule=https,proxyFor=url=>session.resolveProxy(url).then(proxyUrl)}){
 const originalFetch=target.fetch,originalHttp=httpModule.globalAgent,originalHttps=httpsModule.globalAgent;
 // Resolve each destination at request time. A failed proxy must not silently
 // switch to a direct socket, especially for authenticated writes.
 const agent=new ProxyAgent({keepAlive:true,getProxyForUrl:(url,req)=>{
  // A path beginning with // is still on the request host, not a new origin.
  if(req?.path?.startsWith('//')){
   const {protocol}=new URL(url);
   url=new URL(protocol+'//'+req.getHeader('host')+req.path).href;
  }
  return routeFor(url)==='lan'?'':proxyFor(url);
 }});
 const fetchVia=channel=>(input,init)=>channel.fetch(input,{credentials:'omit',...init,bypassCustomProtocolHandlers:true});
 const dispatch=routedFetch({direct:fetchVia(directSession??net),system:fetchVia(net)});
 // Node WebSocket and HTTP clients share the same system proxy decisions as UI.
 const previousAgent=systemAgent;systemAgent=agent;
 httpModule.globalAgent=agent;httpsModule.globalAgent=agent;
 const wrapped=(input,init)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input?.url;
  if(!/^https?:/i.test(url||''))return originalFetch.call(target,input,init);
  return dispatch(input,init);
 };
 target.fetch=wrapped;
 return ()=>{
  if(systemAgent===agent)systemAgent=previousAgent;
  if(target.fetch===wrapped)target.fetch=originalFetch;
  if(httpModule.globalAgent===agent)httpModule.globalAgent=originalHttp;
  if(httpsModule.globalAgent===agent)httpsModule.globalAgent=originalHttps;
  agent.httpAgent.destroy();agent.httpsAgent.destroy();agent.destroy();
 };
}

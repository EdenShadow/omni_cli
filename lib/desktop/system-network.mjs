import tcp from 'node:net';
import tls from 'node:tls';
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
// Connect before handing a socket to ws. The upgrade (and its single-use
// ticket) is written once, even when a failed direct dial needs a proxy.
export class RouteAgent extends ProxyAgent {
 constructor(endpoint,options){super(options);this.endpoint=endpoint;}
 async connect(req,opts){
  const protocol=opts.secureEndpoint?'https:':'http:';
  const address=new URL(protocol+'//'+req.getHeader('host'));
  address.pathname=req.path.split('?')[0];
  const kind=routeFor(address,this.endpoint?.());
  if(kind==='system')return super.connect(req,opts);
  if(kind==='lan')return opts.secureEndpoint?this.httpsAgent:this.httpAgent;
  try{
   return await new Promise((resolve,reject)=>{
    const args={...opts,path:undefined};
    if(opts.secureEndpoint&&!args.servername&&!tcp.isIP(args.host))args.servername=args.host;
    const socket=opts.secureEndpoint?tls.connect(args):tcp.connect(args);
    const timer=setTimeout(()=>socket.destroy(Object.assign(Error('Direct connect timeout'),{code:'ETIMEDOUT'})),3500);
    socket.once('error',error=>{clearTimeout(timer);reject(error);});
    socket.once(opts.secureEndpoint?'secureConnect':'connect',()=>{clearTimeout(timer);resolve(socket);});
   });
  }catch(error){
   if(req.destroyed||!['ETIMEDOUT','ECONNRESET','ECONNREFUSED','EAI_AGAIN','ENOTFOUND','EHOSTUNREACH','ENETUNREACH'].includes(error.code))throw error;
   return super.connect(req,opts);
  }
 }
}
export function installSystemNetwork({net,session,directSession,endpoint,target=globalThis,httpModule=http,httpsModule=https,proxyFor=url=>session.resolveProxy(url).then(proxyUrl)}){
 const originalFetch=target.fetch,originalHttp=httpModule.globalAgent,originalHttps=httpsModule.globalAgent;
 const agent=new RouteAgent(endpoint,{getProxyForUrl:proxyFor});
 const fetchVia=channel=>(input,init)=>channel.fetch(input,{credentials:'omit',...init,bypassCustomProtocolHandlers:true});
 const dispatch=routedFetch({direct:fetchVia(directSession??net),system:fetchVia(net),endpoint,
  hasProxy:async url=>!!(await proxyFor(url))});
 // Node WebSocket and HTTP clients share the same system proxy decisions as UI.
 const previousAgent=systemAgent;systemAgent=agent;
 httpModule.globalAgent=agent;httpsModule.globalAgent=agent;
 const wrapped=(input,init)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input?.url;
  if(!/^https?:/i.test(url||''))return originalFetch.call(target,input,init);
  return dispatch(input,init);
 };
 target.fetch=wrapped;
 return ()=>{if(systemAgent===agent)systemAgent=previousAgent;if(target.fetch===wrapped)target.fetch=originalFetch;if(httpModule.globalAgent===agent)httpModule.globalAgent=originalHttp;if(httpsModule.globalAgent===agent)httpsModule.globalAgent=originalHttps;agent.destroy();};
}

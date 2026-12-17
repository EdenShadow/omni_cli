import {mainlandOrigin,acceleratedRead} from './mainland-upload.mjs';

// The legacy CDN verifies a signed path. COS signs the host too. Only change
// the former, preserving the entire escaped path and query byte for byte.
export function selectCanvasDelivery(cdn,mainland,now=Date.now()){
 if(!Number.isFinite(cdn?.expiresAt)||cdn.expiresAt<=now+10000)return null;
 let url;
 try{url=new URL(cdn.url);}catch{return null;}
 if(url.username||url.password||url.hash||!url.pathname.startsWith('/work/folders/canvases/'))return null;
 const result={url:url.href,expiresAt:cdn.expiresAt,accelerated:true};
 if(url.origin===mainlandOrigin&&url.searchParams.get('q-signature')){
  const fast=acceleratedRead(cdn);
  return fast?{...result,url:fast.href,originalUrl:url.href}:result;
 }
 if(url.origin!=='https://download.wanwu321.com'||!url.searchParams.get('sign'))return null;
 if(mainland){result.originalUrl=url.href;url.hostname='files.wanwu123.cn';result.url=url.href;}
 return result;
}

// Do not put a document ticket or an account identifier in the region request.
export function canvasRegion(probe,now=Date.now){
 let current,until=0;
 return ()=>{
  if(!current||now()>=until){
   until=now()+300000;
   current=Promise.resolve().then(probe).then(value=>value===true).catch(()=>{until=now()+30000;return false;});
  }
  return current;
 };
}

// One cache per open document, never shared between users, grants or frames.
// Protected URLs may be coalesced while pending but are never reused later.
export function createCanvasFileResolver(read,now=Date.now){
 const entries=new Map();
 function resolve(id,{cdn=true,refresh=false}={}){
  const key=JSON.stringify([id,cdn]),prior=entries.get(key);
  if(prior&&(prior.pending?(!refresh||prior.refresh):(!refresh&&now()<prior.until)))return prior.promise;
  const entry={pending:true,refresh};
  entry.promise=Promise.resolve().then(()=>read(id,{cdn,refresh})).then(file=>{
   entry.pending=false;
   entry.until=Math.min(now()+180000,file.expiresAt-30000);
   if(entries.get(key)===entry&&(!cdn||!file.accelerated||!(entry.until>now())))entries.delete(key);
   return file;
  },error=>{if(entries.get(key)===entry)entries.delete(key);throw error;});
  entries.delete(key);entries.set(key,entry);
  if(entries.size>256)entries.delete(entries.keys().next().value);
  return entry.promise;
 }
 return {resolve,clear:()=>entries.clear()};
}

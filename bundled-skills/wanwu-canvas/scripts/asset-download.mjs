// Skills are installed independently of the app. Keep the resolver in sync
// with shared/canvas-delivery: never change the host of a COS signature.
const resolver='https://wanwu321.com/api/client-updates/download?file=stable-mac-arm64.json';
const mainlandOrigin='https://wanwu-files-cn-1465647384.cos.ap-guangzhou.myqcloud.com';
const options={credentials:'omit', redirect:'error'};
async function mainland(fetcher) {
  try {
    const reply=await fetcher(resolver,{...options, cache:'no-store', signal:AbortSignal.timeout(2000)});
    await reply.body?.cancel();
    return reply.ok && reply.headers.get('x-wanwu-region')==='CN';
  } catch { return false; }
}

async function candidates(cdn, fetcher) {
  if (!cdn?.url || (Number.isFinite(cdn.expiresAt) && cdn.expiresAt<=Date.now()+10000)) return [];
  let url;
  try { url = new URL(cdn.url); } catch { return []; }
  if (url.username || url.password || url.hash || !url.pathname.startsWith('/work/folders/canvases/')) return [];
  if (url.origin===mainlandOrigin && url.searchParams.get('q-signature')) {
    if(cdn.acceleratedUrl)try{
      const fast=new URL(cdn.acceleratedUrl);
      if(fast.origin==='https://wanwu-files-cn-1465647384.cos.accelerate.myqcloud.com'&&fast.pathname===url.pathname&&
         !fast.username&&!fast.password&&!fast.hash&&fast.searchParams.get('q-signature'))return [fast.href,url.href];
    }catch{}
    return [url.href];
  }
  if (url.origin!=='https://download.wanwu321.com' || !url.searchParams.get('sign')) return [];
  const paths=[url.href];
  if (await mainland(fetcher)) {
    url.hostname='files.wanwu123.cn';
    paths.unshift(url.href);
  }
  return paths;
}

export async function downloadResponse(ticket, cdn=true, fetcher=fetch) {
  const paths = cdn ? await candidates(ticket.cdn, fetcher) : [];
  if (ticket.url && !paths.includes(ticket.url)) paths.push(ticket.url);
  for (const url of paths) {
    const start=new AbortController(), timer=setTimeout(()=>start.abort(),5000);
    try {
      const response=await fetcher(url, {...options, signal:AbortSignal.any([start.signal, AbortSignal.timeout(600000)])});
      if (response.status===200) return response;
      await response.body?.cancel();
    } catch { /* Retry with the next authorized path; never print tickets. */ }
    finally { clearTimeout(timer); }
  }
  throw Error('Download unavailable; request a fresh attachment ticket');
}

import {walletQuota} from './runtime-quota.mjs';

// Resolve billing only for the actual selected model route. Similar display
// names and third-party OpenAI-compatible routes are not billing identities.
export async function dshQuota(ctx,provider) {
  if(provider==='deepseek-account') {
    const account=ctx.get('deepseekAccount');
    if(!account?.getBalance)return [];
    const wallet=await account.getBalance({version:process.env.npm_package_version||'0.0.0',locale:'en',timezoneOffsetSeconds:-60*new Date().getTimezoneOffset()});
    if(wallet?.status==='failed')throw Error('Quota unavailable');
    return [...walletQuota(wallet?.value),...walletQuota(wallet?.bonusWallets,true)];
  }
  const config=id=>{
    const entry=[...ctx.loader.entries()].find(e=>e.options.id===id&&e.fiber);
    return entry?.fiber.effectiveConfig??entry?.fiber.config;
  };
  const official=provider==='deepseek-official';
  const native=official?config('llm-deepseek-api-key'):null;
  const route=official?null:config('llm-pi-ai')?.providers?.get?.()?.[provider];
  if(!native&&!route)return [];
  const environment=ctx.get('launchEnvironment');
  const base=official?(native.baseURL?.get?.()??environment?.get('DEEPSEEK_BASE_URL')?.value??process.env.DEEPSEEK_BASE_URL??'https://api.deepseek.com/anthropic'):route.baseURL;
  if(typeof base!=='string')return [];
  let url;
  try{url=new URL(base);}catch{return [];}
  const deepseek=url.origin==='https://api.deepseek.com';
  const points=url.origin==='https://quikwin.ai';
  if((!deepseek&&!points)||url.username||url.password||url.search||url.hash)return [];
  const ref=official?(native.apiKeyEnv?.get?.()??'DEEPSEEK_API_KEY'):route.apiKeyEnv;
  if(typeof ref!=='string'||!ref)return [];
  const credentials=ctx.get('credentials');
  const key=credentials?(await credentials.resolve(ref))?.value:(environment?.get(ref)?.value??process.env[ref]);
  if(!key)return [];
  const response=await fetch(deepseek?'https://api.deepseek.com/user/balance':'https://quikwin.ai/api/auth/billing/balance',{
    headers:{Authorization:'Bearer '+key},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
  });
  if(!response.ok){await response.body?.cancel();throw Error('Quota unavailable');}
  const data=await response.json();
  if(points)return Number.isFinite(data?.data?.balance_points)?[{kind:'points',amount:data.data.balance_points}]:[];
  return walletQuota(data?.balance_infos?.map(row=>({currency:row.currency,balance:row.total_balance})));
}

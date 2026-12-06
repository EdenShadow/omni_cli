// Runtime readers return only display metrics. Account identities, credentials
// and raw upstream errors never cross the device bridge.
const percent = n => Number.isFinite(n) && n >= 0 && n <= 100;
const timestamp = value => {
  const n = typeof value === 'string' ? Date.parse(value) : value;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
};
function meter(kind, used, reset, extra = {}) {
  if (!percent(used)) return [];
  return [{kind, remaining:100-used, ...extra, resetsAt:timestamp(reset)}];
}
export function claudeQuota(usage) {
  if (!usage?.rate_limits_available) return [];
  return [['five_hour',300],['seven_day',10080]].flatMap(([key,minutes]) => {
    const w = usage.rate_limits?.[key];
    return meter('window',w?.utilization,w?.resets_at,{minutes});
  });
}
export function codexQuota(data) {
  const limits = data?.rateLimitsByLimitId?.codex ?? data?.rateLimits;
  return [limits?.primary,limits?.secondary].flatMap(w =>
    Number.isSafeInteger(w?.windowDurationMins) && w.windowDurationMins > 0
      ? meter('window',w.usedPercent,w.resetsAt * 1000,{minutes:w.windowDurationMins}) : []);
}
export function agyQuota(data) {
  const groups = data?.command?.name === 'usage' ? data.command.data?.groups : undefined;
  if (!Array.isArray(groups)) return [];
  return groups.slice(0,8).flatMap(g => (Array.isArray(g?.buckets) ? g.buckets : []).flatMap(b => {
    const minutes = {weekly:10080,'5h':300}[b?.window];
    return minutes && Number.isFinite(b.remaining_fraction)
      ? meter('window',100 - b.remaining_fraction * 100,b.reset_time,{minutes,group:String(g.name||'').slice(0,80)}) : [];
  }).sort((a,b)=>a.minutes-b.minutes));
}
export function cursorQuota(data) {
  const p = data?.planUsage;
  if (!p) return [];
  const reset = Number(data.billingCycleEnd);
  const pools = [...meter('model',p.autoPercentUsed,reset), ...meter('api',p.apiPercentUsed,reset)];
  if (pools.length) return pools;
  const used = p.totalPercentUsed ?? (p.limit > 0 && Number.isFinite(p.includedSpend) ? 100*p.includedSpend/p.limit : undefined);
  return meter('cycle',used,reset);
}
export function walletQuota(rows,bonus=false) {
  return (Array.isArray(rows)?rows:[]).flatMap(row=>{
    const value=row?.balance;
    if (!['CNY','USD'].includes(row?.currency) || typeof value!=='string' || !/^-?\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) return [];
    return [{kind:bonus?'bonus':'money',currency:row.currency,amount:Number(value)}];
  });
}
export async function readRuntimeQuota(bridge,provider,model,cwd,interactive=false) {
  let metrics;
  if (provider==='wanwu') {
    const wallet=await bridge.builtinRuntime.balance();
    if (wallet.error) throw Error('Quota unavailable');
    metrics=Number.isFinite(wallet.points)?[{kind:'points',amount:wallet.points}]:[];
  } else {
    metrics=await bridge.adapter(provider).quota(model,cwd,interactive);
    if(provider==='cursor'&&metrics?.requiresKeychain)return {metrics:[],requiresKeychain:true,checkedAt:Date.now()};
  }
  return {metrics:metrics.slice(0,16),checkedAt:Date.now()};
}

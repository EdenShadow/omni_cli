// One ordered catalog for device binding, session creation and skill sync.
export const PROVIDERS = Object.freeze([ 'codex', 'claude', 'antigravity', 'cursor', 'dsh']);
export const PROVIDER_NAMES = Object.freeze({wanwu:'万物 AI',codex:'Codex',claude:'Claude Code',antigravity:'Antigravity',cursor:'Cursor',dsh:'DeepSeek Harness'});
export const providerName = (provider, english = false) => provider === 'wanwu' && english ? 'Omni AI' : PROVIDER_NAMES[provider] || provider;

export function orderedProviders(providers) {
  return PROVIDERS.filter(provider => providers?.includes(provider));
}

// Login and supervision stay on the host. Team-capable bridges also accept a
// manual turn from an authenticated project member.
export function canUseAntigravity(actorId, ownerId, memberAntigravity) {
  return !!actorId && !!ownerId && (actorId === ownerId || memberAntigravity === true);
}
// The caller receives a project-scoped device snapshot. Use its advertised
// bridge capability on every read, including after reconnects or device locks.
export function canUseSessionRuntime(device, provider, userId) {
  if (!device || device.accessLocked || !userId || !PROVIDERS.includes(provider)) return false;
  return provider !== 'antigravity' || canUseAntigravity(userId, device.userId, device.memberAntigravity);
}
// Project membership and computer access are checked by the caller.
export function canReadRuntimeQuota(provider, actorId, ownerId) {
  return !!actorId && !!ownerId && (actorId === ownerId || provider === 'codex');
}
export function supportsSessionCopy(provider, localId, antigravityFork) {
  return provider !== 'antigravity' || /^(pending|switch)-/.test(localId ?? '') || antigravityFork === true;
}
export const ANTIGRAVITY_OWNER_MESSAGE = '这台设备只允许设备主人使用 Antigravity / Only the device owner can use Antigravity on this device.';
export const requiresInteractiveSession = provider => provider === 'antigravity';
export const supportsBackgroundTasks = provider => PROVIDERS.includes(provider) && !requiresInteractiveSession(provider);
export const INTERACTIVE_RUNTIME_MESSAGE = 'Antigravity 仅支持手动会话 / Antigravity supports manual sessions only.';

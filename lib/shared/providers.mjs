// One ordered catalog for device binding, session creation and skill sync.
export const PROVIDERS = Object.freeze([ 'codex', 'claude', 'antigravity', 'cursor', 'dsh']);
export const PROVIDER_NAMES = Object.freeze({wanwu:'万物 AI',codex:'Codex',claude:'Claude Code',antigravity:'Antigravity',cursor:'Cursor',dsh:'DeepSeek Harness'});
export const providerName = (provider, english = false) => provider === 'wanwu' && english ? 'Omni AI' : PROVIDER_NAMES[provider] || provider;

export function orderedProviders(providers) {
  return PROVIDERS.filter(provider => providers?.includes(provider));
}

// The native Antigravity sign-in is for a person supervising their own ACP session.
export const requiresInteractiveSession = provider => provider === 'antigravity';
export const supportsBackgroundTasks = provider => PROVIDERS.includes(provider) && !requiresInteractiveSession(provider);
export const INTERACTIVE_RUNTIME_MESSAGE = 'Antigravity 目前仅支持设备所有者手动发起的 AI 会话 / Antigravity currently supports interactive sessions driven by the device owner.';

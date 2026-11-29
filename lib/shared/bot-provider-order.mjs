import {requiresInteractiveSession} from './providers.mjs';

export const DEFAULT_EXECUTION_PERMISSION_ORDER = Object.freeze(['codex', 'claude', 'antigravity', 'cursor', 'dsh', 'wanwu']);
// The wire order is shared by desktop and headless devices, even when their local catalogs differ.
export const DEFAULT_BOT_PROVIDER_ORDER = Object.freeze(DEFAULT_EXECUTION_PERMISSION_ORDER.filter(provider => !requiresInteractiveSession(provider)));

export function normalizeBotProviderOrder(value) {
  const known = DEFAULT_BOT_PROVIDER_ORDER;
  return [...new Set([...(Array.isArray(value) ? value.filter(p => known.includes(p)) : []), ...known])];
}

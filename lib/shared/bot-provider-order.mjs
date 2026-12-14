import {requiresInteractiveSession} from './providers.mjs';

export const DEFAULT_EXECUTION_PERMISSION_ORDER = Object.freeze(['codex', 'claude', 'antigravity', 'cursor', 'dsh', 'wanwu']);
// The wire order is shared by desktop and headless devices, even when their local catalogs differ.
export const DEFAULT_BOT_PROVIDER_ORDER = Object.freeze(DEFAULT_EXECUTION_PERMISSION_ORDER.filter(provider => !requiresInteractiveSession(provider)));

export function normalizeBotProviderOrder(value) {
  const known = DEFAULT_BOT_PROVIDER_ORDER;
  return [...new Set([...(Array.isArray(value) ? value.filter(p => known.includes(p)) : []), ...known])];
}

export function normalizeExecutionPermissionOrder(value) {
  const saved = Array.isArray(value) ? value.filter(p => DEFAULT_EXECUTION_PERMISSION_ORDER.includes(p)) : [];
  const order = [...new Set([...saved, ...DEFAULT_BOT_PROVIDER_ORDER])];
  // An older preference contains only background runtimes. Keep their relative order.
  DEFAULT_EXECUTION_PERMISSION_ORDER.forEach((provider, index) => {
    if (!order.includes(provider)) order.splice(index, 0, provider);
  });
  return order;
}

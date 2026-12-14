import {normalizeBotProviderOrder, normalizeExecutionPermissionOrder} from '../shared/bot-provider-order.mjs';
import {requiresInteractiveSession} from '../shared/providers.mjs';

const account = store => store.userId ? JSON.stringify([store.endpoint || '', store.userId]) : null;
export function botProviderOrder(store) {
  return normalizeBotProviderOrder(store.botProviderOrders?.[account(store)]);
}
export function executionPermissionOrder(store) {
  return normalizeExecutionPermissionOrder(store.botProviderOrders?.[account(store)]);
}
export function saveBotProviderOrder(store, save, order, includeManual = false) {
  const key = account(store);
  const normalized = includeManual ? normalizeExecutionPermissionOrder(order) : normalizeBotProviderOrder(order);
  // Older priority editors can omit Cursor and only edit the background entries.
  const expected = !includeManual && Array.isArray(order) && !order.includes('cursor') ? normalized.filter(p => p !== 'cursor') : normalized;
  if (!key || !Array.isArray(order) || order.length !== expected.length || expected.some(p => !order.includes(p)))
    throw Error('Invalid Bot runtime order');
  const previous = store.botProviderOrders;
  let backgroundIndex = 0;
  const display = includeManual ? normalized : executionPermissionOrder(store).map(provider =>
    requiresInteractiveSession(provider) ? provider : normalized[backgroundIndex++]);
  store.botProviderOrders = {...previous, [key]: display};
  try { save(); } catch (error) { store.botProviderOrders = previous; throw error; }
  return normalized;
}

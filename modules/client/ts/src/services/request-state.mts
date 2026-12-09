// State per request on the server, one value per tab in the browser. This file imports no Node
// module: on the server it reads the scope storage that `request-scope.mts` puts on `globalThis`.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/** The `globalThis` key of the request scope storage that `request-scope.mts` creates. */
export const REQUEST_SCOPE_KEY = Symbol.for('launchwright.client.requestScope');

interface ScopeStorage {
  getStore(): Map<string, unknown> | undefined;
}

/** The one state map of a browser tab. */
const TAB_STATE = new Map<string, unknown>();

function onServer(): boolean {
  return typeof window === 'undefined';
}

function scopeMap(key: string): Map<string, unknown> {
  if (!onServer()) return TAB_STATE;
  const store = (globalThis as { [REQUEST_SCOPE_KEY]?: ScopeStorage })[REQUEST_SCOPE_KEY]?.getStore();
  if (store === undefined) {
    throw new LaunchwrightError('client.request_state.scope', `requestState("${key}") ran on the server outside a request render. Read it inside a page, a component or a load function`, {
      context: { key },
    });
  }
  return store;
}

/**
 * The value of `key` for the current request, made by `init` on the first read. On the server
 * each request render has its own values. In the browser the tab keeps one value per key.
 * Throws `client.request_state.scope` on the server outside a request render.
 */
export function requestState<T>(key: string, init: () => T): T {
  const map = scopeMap(key);
  if (!map.has(key)) map.set(key, init());
  return map.get(key) as T;
}

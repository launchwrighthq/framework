// The request scope of a server render: one Map per request in an `AsyncLocalStorage`. Only the
// server imports this file. The storage sits on `globalThis` under a registered symbol, so a
// server bundle that holds its own copy of this module shares the scope with the renderer.
import { AsyncLocalStorage } from 'node:async_hooks';
import { REQUEST_SCOPE_KEY } from './request-state.mts';

type ScopeStorage = AsyncLocalStorage<Map<string, unknown>>;

function storage(): ScopeStorage {
  const holder = globalThis as { [REQUEST_SCOPE_KEY]?: ScopeStorage };
  holder[REQUEST_SCOPE_KEY] ??= new AsyncLocalStorage<Map<string, unknown>>();
  return holder[REQUEST_SCOPE_KEY];
}

/** Runs `fn` in a new, empty request scope. Async work that `fn` starts keeps the scope. */
export function runInRequestScope<T>(fn: () => T): T {
  return storage().run(new Map<string, unknown>(), fn);
}

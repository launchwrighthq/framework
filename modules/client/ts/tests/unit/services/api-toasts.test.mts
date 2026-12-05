import { createToastStore, TOAST_KEYS, TOAST_WORDS, toastPresets } from '@launchwrighthq/ui';
import { describe, expect, it } from 'vitest';
import { apiToasts, ClientApiError } from '../../../src/index.mts';

function setup(opts: Parameters<typeof apiToasts>[1] = {}) {
  const store = createToastStore({ setTimer: () => 0, clearTimer: () => undefined });
  return { store, hooks: apiToasts(toastPresets(store), opts) };
}

describe('apiToasts', () => {
  it('shows the persistent network toast for a failure before a response and clears it on the next response', () => {
    const { store, hooks } = setup();
    hooks.onError(new ClientApiError(0, 'client.timeout', 'GET /v1/me had no response after 5000 ms'));
    expect(store.list().map((t) => t.key)).toEqual([TOAST_KEYS.network]);
    hooks.onResponse(new Response('ok'));
    expect(store.list()).toEqual([]);
  });

  it('shows the rate limit toast with the wait of Retry-After', () => {
    const { store, hooks } = setup();
    hooks.onError(new ClientApiError(429, 'ratelimit.exceeded', 'slow down', { retryAfter: 30 }));
    expect(store.list().map((t) => t.message)).toEqual([TOAST_WORDS.rateLimited.replace('{seconds}', '30')]);
  });

  it('shows the sentence of the code for a server error and never the server message', () => {
    const { store, hooks } = setup({ sentence: (err) => (err.code === 'orders.locked' ? 'The order is locked.' : undefined) });
    hooks.onError(new ClientApiError(409, 'orders.locked', 'row lock held by pid 4411'));
    hooks.onError(new ClientApiError(500, 'http.error', 'db: connection refused'));
    expect(store.list().map((t) => t.message)).toEqual(['The order is locked.', TOAST_WORDS.failed]);
  });

  it('raises no toast for auth, invalid and not_found by default', () => {
    const { store, hooks } = setup();
    for (const status of [401, 422, 404]) hooks.onError(new ClientApiError(status, 'x', 'x'));
    expect(store.list()).toEqual([]);
  });
});

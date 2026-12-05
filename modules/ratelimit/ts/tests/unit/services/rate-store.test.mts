// `RATE_STORE` of `http` counts in the default store of the module, so `rateLimit()` and the
// inline rates of `api` endpoints share the count of every process that uses that store.
import { buildHonoApp, httpProvider, RATE_STORE, type RateStore, rateLimit, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { DefaultStoreRates, HTTP_RATE_PREFIX } from '../../../src/services/rate-store.mts';
import { FakeRateStoreDriver, RATE_STORES, ratelimitProvider } from '../../../src/index.mts';

const quiet = jsonLogger({ write: () => undefined });
const opened: App[] = [];

afterEach(async () => {
  for (const app of opened.splice(0)) await app.shutdown();
});

async function boot(extra: Parameters<typeof createApp>[0]['providers'] = []): Promise<App> {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider, ...extra, ratelimitProvider], config: { ratelimit: { store: 'fake' } }, logger: quiet });
  opened.push(app);
  await app.boot();
  return app;
}

describe('DefaultStoreRates', () => {
  it('replaces the memory RATE_STORE of http and counts rateLimit in the default store', async () => {
    const app = await boot();
    expect(app.get(RATE_STORE)).toBeInstanceOf(DefaultStoreRates);
    const hono = buildHonoApp(app, [routes((r) => r.get('/r', () => 'ok', { middleware: [rateLimit('2/min')], id: 'r' }))]);
    const send = () => hono.request('/r', {}, { lwRemoteAddr: '203.0.113.1' });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
    const store = app.get(RATE_STORES).driver('fake') as FakeRateStoreDriver;
    expect(new Set(store.calls.map((c) => c.key))).toEqual(new Set([`${HTTP_RATE_PREFIX}rl:2/min:r|203.0.113.1`]));
  });

  it('reads local from the shared capability of the default store', async () => {
    const app = await boot();
    expect(app.get(RATE_STORE).local).toBe(true);
  });

  it('keeps a RATE_STORE that the project bound', async () => {
    const own: RateStore = { hit: async (_key, windowMs, now) => ({ count: 1, resetAt: now + windowMs }) };
    const app = await boot([provider({ name: 'project', register: (a) => a.instance(RATE_STORE, own) })]);
    expect(app.get(RATE_STORE)).toBe(own);
  });
});

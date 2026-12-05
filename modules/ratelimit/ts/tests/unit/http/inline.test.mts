// An inline route rate such as '60/min' counts in the ratelimit store when the module is installed.
import { buildHonoApp, httpProvider, MemoryRateStore, RATE_STORE, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeRateStoreDriver, RATE_STORES, RATELIMIT, ratelimitProvider } from '../../../src/index.mts';

const quiet = jsonLogger({ write: () => undefined });
const opened: App[] = [];

afterEach(async () => {
  for (const app of opened.splice(0)) await app.shutdown();
});

async function boot(withRatelimit: boolean): Promise<App> {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider, ...(withRatelimit ? [ratelimitProvider] : [])], config: { ratelimit: { store: 'fake' } }, logger: quiet });
  opened.push(app);
  await app.boot();
  return app;
}

const table = routes((r) => {
  r.get('/items', () => 'ok', { rateLimit: '2/min' });
  r.get('/other', () => 'ok', { rateLimit: '2/min', id: 'other' });
});

describe('inline route rate', () => {
  it('counts in the configured store and sends X-RateLimit-* when the ratelimit module is installed', async () => {
    const app = await boot(true);
    const local = new MemoryRateStore();
    app.instance(RATE_STORE, local);
    const hono = buildHonoApp(app, [table]);
    const send = (path: string, ip = '203.0.113.1') => hono.request(path, {}, { lwRemoteAddr: ip });
    const first = await send('/items');
    expect(first.status).toBe(200);
    expect(first.headers.get('x-ratelimit-limit')).toBe('2');
    expect(first.headers.get('x-ratelimit-remaining')).toBe('1');
    expect((await send('/items')).status).toBe(200);
    const third = await send('/items');
    expect(third.status).toBe(429);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(await third.json()).toEqual({ error: { code: 'ratelimit.limited', message: 'Too many requests' } });
    expect((await send('/items', '203.0.113.2')).status).toBe(200);
    expect((await send('/other')).status).toBe(200);

    const store = app.get(RATE_STORES).driver('fake') as FakeRateStoreDriver;
    expect(new Set(store.calls.map((c) => c.key))).toEqual(
      new Set(['rl:inline:GET /items:fw:203.0.113.1', 'rl:inline:GET /items:fw:203.0.113.2', 'rl:inline:other:fw:203.0.113.1']),
    );
    expect(local.size).toBe(0);
    expect(app.get(RATELIMIT).has('inline:GET /items')).toBe(true);
  });

  it('shares one count between two processes that use one store', async () => {
    const shared = new FakeRateStoreDriver();
    const servers = await Promise.all(
      [1, 2].map(async () => {
        const app = await boot(true);
        app.get(RATE_STORES).extend('fake', () => shared);
        return buildHonoApp(app, [table]);
      }),
    );
    const statuses: number[] = [];
    for (const hono of [...servers, ...servers]) statuses.push((await hono.request('/items', {}, { lwRemoteAddr: '198.51.100.9' })).status);
    expect(statuses).toEqual([200, 200, 429, 429]);
  });

  it('counts in the RATE_STORE of http in this process without the ratelimit module', async () => {
    const app = await boot(false);
    const local = new MemoryRateStore();
    app.instance(RATE_STORE, local);
    const hono = buildHonoApp(app, [table]);
    const send = () => hono.request('/items', {}, { lwRemoteAddr: '203.0.113.1' });
    expect((await send()).headers.get('x-ratelimit-remaining')).toBe('1');
    expect((await send()).status).toBe(200);
    const third = await send();
    expect(third.status).toBe(429);
    expect(await third.json()).toEqual({ error: { code: 'http.rate.limited', message: 'Too many requests' } });
    expect(local.size).toBe(1);
  });
});

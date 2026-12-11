import { CACHE, type CacheConfig, cacheProvider, CacheManager, FakeCacheDriver } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { buildHonoApp, HTTP_MIDDLEWARE, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, CLOCK, CONFIG, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { analyticsProvider, type FakeGa4Driver, GA4 } from '../../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });
const PATH = '/v1/analytics/collect';
const START = '2026-12-07T10:00:00Z';
const START_S = Math.floor(Date.parse(START) / 1000);

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/** Replaces the cache and the clock, so two apps share one cache like two replicas share Redis. */
function shared(cache: FakeCacheDriver, clock: FakeClock) {
  return provider({
    name: 'shared-cache',
    requires: ['cache'],
    register(app) {
      app.instance(CLOCK, clock);
      app.singleton(CACHE, (c) => new CacheManager(c.get(CONFIG).section<CacheConfig>('cache'), c).extend('shared', () => cache));
    },
  });
}

async function serve(cache: FakeCacheDriver, clock: FakeClock, ga4: Record<string, unknown> = {}) {
  const app = createApp({
    providers: [httpProvider, fixedSizingProvider, dbProvider, cacheProvider, shared(cache, clock), analyticsProvider],
    config: {
      db: { driver: 'pglite' },
      cache: { default: 'shared' },
      analytics: { ga4: { mode: 'server', measurementId: 'G-ABC123XYZ9', consentDefault: 'granted', drivers: { fake: { apiSecret: 'fake-secret' } }, ...ga4 } },
    },
    env: 'local',
    logger: silent,
  });
  await app.boot();
  apps.push(app);
  return { app, hono: buildHonoApp(app, []), fake: app.get(GA4).drivers.driver() as FakeGa4Driver };
}

function beacon(body: unknown, cookie?: string): RequestInit {
  // The page posts a JSON Blob with sendBeacon: the CSRF origin check refuses another type.
  return { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) };
}

function cookieOf(res: Response): string {
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

/** The client id of a signed `lw_cid` that a response sets. */
function clientIdOf(res: Response): string {
  return cookieOf(res).slice('lw_cid='.length).split('.').slice(0, 2).join('.');
}

/** The cache writes of a test: every `set` and `incr`. */
function writes(cache: FakeCacheDriver): string[] {
  return cache.calls.filter((c) => c.op === 'set' || c.op === 'incr').map((c) => c.key);
}

describe('POST /v1/analytics/collect', () => {
  it('sets a signed lw_cid and sends the first session with no cache write', async () => {
    const cache = new FakeCacheDriver();
    const clock = fakeClock(START);
    const { hono, fake } = await serve(cache, clock);
    const res = await hono.request(PATH, beacon({ events: [{ name: 'page_view', params: { page_location: 'https://app.example.com/a#tgWebAppData=x' } }] }));
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toMatch(/^lw_cid=\d{10}\.\d{10}\.[A-Za-z0-9_-]{43}; Path=\/; Max-Age=63072000; HttpOnly; Secure; SameSite=Lax$/);
    const cid = clientIdOf(res);
    expect(writes(cache)).toEqual([]);
    expect(fake.sent).toHaveLength(1);
    const body = fake.sent[0]?.request.body;
    expect(body?.client_id).toBe(cid);
    expect(body?.events[0]?.params).toMatchObject({ page_location: 'https://app.example.com/a', session_id: START_S });
  });

  it('opens the cache session of a signed lw_cid and keeps the first session id', async () => {
    const cache = new FakeCacheDriver();
    const clock = fakeClock(START);
    const { hono, fake } = await serve(cache, clock);
    const first = await hono.request(PATH, beacon({ events: [{ name: 'page_view' }] }));
    await clock.advance(60_000);
    const second = await hono.request(PATH, beacon({ events: [{ name: 'login' }] }, cookieOf(first)));
    expect(second.headers.get('set-cookie')).toBeNull();
    expect(await cache.get(`analytics:ga4:session:${clientIdOf(first)}`)).toEqual({ id: START_S, number: 1 });
    expect(fake.sent.map((x) => x.request.body.events[0]?.params.session_id)).toEqual([START_S, START_S]);
  });

  it.each([
    { name: 'an unsigned lw_cid', cookie: 'lw_cid=1234567890.1765101600' },
    { name: 'a lw_cid with a forged signature', cookie: `lw_cid=1234567890.1765101600.${'A'.repeat(43)}` },
    { name: 'a _ga cookie', cookie: '_ga=GA1.1.1234567890.1765101600' },
  ])('writes no cache key for $name, sends its client id and signs it', async ({ cookie }) => {
    const cache = new FakeCacheDriver();
    const { hono, fake } = await serve(cache, fakeClock(START));
    const res = await hono.request(PATH, beacon({ events: [{ name: 'page_view' }] }, cookie));
    expect([res.status, writes(cache), fake.sent[0]?.request.body.client_id, clientIdOf(res)]).toEqual([204, [], '1234567890.1765101600', '1234567890.1765101600']);
  });

  it.each([
    { name: 'a bad page_location', events: [{ name: 'page_view' }, { name: 'page_view', params: { page_location: 'https://[x' } }], field: 'events.1.params.page_location' },
    { name: 'params that the catalogue refuses', events: [{ name: 'search', params: {} }], field: 'params.search_term' },
  ])('answers 400 for $name and writes no cache key, also with a signed lw_cid', async ({ events, field }) => {
    const cache = new FakeCacheDriver();
    const { hono, fake } = await serve(cache, fakeClock(START));
    const signed = cookieOf(await hono.request(PATH, beacon({ events: [{ name: 'page_view' }] })));
    const res = await hono.request(PATH, beacon({ events }, signed));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'analytics.ga4.invalid', field } });
    expect([writes(cache), fake.sent]).toEqual([[], [expect.anything()]]);
  });

  it('gives one session id from two app instances on one cache', async () => {
    const cache = new FakeCacheDriver();
    const clock = fakeClock(START);
    const a = await serve(cache, clock);
    const b = await serve(cache, clock);
    const first = await a.hono.request(PATH, beacon({ events: [{ name: 'page_view' }] }));
    await clock.advance(60_000);
    await b.hono.request(PATH, beacon({ events: [{ name: 'login' }] }, cookieOf(first)));
    await clock.advance(60_000);
    await a.hono.request(PATH, beacon({ events: [{ name: 'login' }] }, cookieOf(first)));
    const ids = [...a.fake.sent, ...b.fake.sent].map((s) => s.request.body.events[0]?.params.session_id);
    expect(ids).toEqual([START_S, START_S, START_S]);
    expect(b.fake.sent[0]?.request.body.client_id).toBe(clientIdOf(first));
  });

  it('sends the user_id of the body raw, as the page tag does', async () => {
    const { hono, fake } = await serve(new FakeCacheDriver(), fakeClock());
    await hono.request(PATH, beacon({ surface: 'web', user_id: 'user-42', events: [{ name: 'page_view' }] }));
    expect(fake.sent[0]?.request.body.user_id).toBe('user-42');
  });

  it('answers 400 for a user_id that is not the id of the signed-in actor', async () => {
    const { app, fake } = await serve(new FakeCacheDriver(), fakeClock());
    app.instance(HTTP_MIDDLEWARE, [async (ctx, next) => ((ctx.actor = { id: 'user-7' }), next())]);
    const hono = buildHonoApp(app, []);
    const other = await hono.request(PATH, beacon({ user_id: 'user-42', events: [{ name: 'page_view' }] }));
    expect([other.status, await other.json()]).toEqual([400, expect.objectContaining({ error: expect.objectContaining({ code: 'analytics.ga4.invalid', field: 'user_id' }) })]);
    expect((await hono.request(PATH, beacon({ user_id: 'user-7', events: [{ name: 'page_view' }] }))).status).toBe(204);
    expect(fake.sent.map((x) => x.request.body.user_id)).toEqual(['user-7']);
  });

  it('answers 400 with the field for more than 25 events', async () => {
    const { hono, fake } = await serve(new FakeCacheDriver(), fakeClock());
    const events = Array.from({ length: 26 }, () => ({ name: 'page_view' }));
    const res = await hono.request(PATH, beacon({ events }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'analytics.ga4.invalid', field: 'events' } });
    expect(fake.sent).toEqual([]);
  });

  it('answers 400 for params that the catalogue refuses', async () => {
    const { hono } = await serve(new FakeCacheDriver(), fakeClock());
    const res = await hono.request(PATH, beacon({ events: [{ name: 'search', params: {} }] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'analytics.ga4.invalid', field: 'params.search_term' } });
  });

  it('answers 204 and sends nothing when analytics consent is denied', async () => {
    const { hono, fake } = await serve(new FakeCacheDriver(), fakeClock());
    const res = await hono.request(PATH, beacon({ events: [{ name: 'page_view' }] }, 'lw_consent=a:d,d:d'));
    expect(res.status).toBe(204);
    expect(fake.sent).toEqual([]);
  });

  it.each([
    { name: 'a denied lw_consent cookie', ga4: {}, cookie: 'lw_consent=a:d,d:d; lw_cid=1234567890.1765101600' },
    { name: 'no lw_consent cookie and consentDefault denied', ga4: { consentDefault: 'denied' }, cookie: undefined },
  ])('sets no lw_cid cookie and opens no cache session with $name', async ({ ga4, cookie }) => {
    const cache = new FakeCacheDriver();
    const { hono } = await serve(cache, fakeClock(START), ga4);
    const res = await hono.request(PATH, beacon({ events: [{ name: 'page_view' }] }, cookie));
    expect(res.status).toBe(204);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(cache.calls.filter((c) => c.key.startsWith('analytics:ga4:session:'))).toEqual([]);
  });

  it('answers 400 for refused params also without an analytics grant', async () => {
    const { hono } = await serve(new FakeCacheDriver(), fakeClock(), { consentDefault: 'denied' });
    const res = await hono.request(PATH, beacon({ events: [{ name: 'search', params: {} }] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'analytics.ga4.invalid', field: 'params.search_term' } });
  });

  it('mounts no route in client mode', async () => {
    const { hono } = await serve(new FakeCacheDriver(), fakeClock(), { mode: 'client' });
    expect((await hono.request(PATH, beacon({ events: [{ name: 'page_view' }] }))).status).toBe(404);
  });
});

// ratelimitProvider: boot checks, the RATE_POLICIES binding, and a route test per algorithm.
import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { buildHonoApp, HTTP_GUARDS, httpProvider, type Middleware, RATE_POLICIES, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, BootError, CLOCK, createApp, jsonLogger, type Provider } from '@launchwrighthq/kernel';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeRateStoreDriver, QUOTAS, quotaHolder, RATE_STORES, RATELIMIT, ratelimitProvider } from '../../src/index.mts';

const quiet = jsonLogger({ write: () => undefined });
const opened: App[] = [];
let clock: FakeClock;

async function boot(ratelimit: Record<string, unknown>, more: Provider[] = [], config: Record<string, unknown> = {}): Promise<App> {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider, ...more, ratelimitProvider], config: { ratelimit, ...config }, logger: quiet });
  opened.push(app);
  app.instance(CLOCK, clock);
  await app.boot();
  return app;
}

async function bootError(ratelimit: Record<string, unknown>, more: Provider[] = [], config: Record<string, unknown> = {}): Promise<BootError> {
  const err = await boot(ratelimit, more, config).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

beforeEach(() => {
  clock = fakeClock(new Date(1_800_000_000_000).toISOString());
});

afterEach(async () => {
  for (const app of opened.splice(0)) await app.shutdown();
});

describe('ratelimitProvider boot', () => {
  it('binds RATELIMIT and the RATE_POLICIES of http to one limiter', async () => {
    const app = await boot({ policies: { a: { limit: 1, window: '1m' } } });
    expect(app.get(RATE_POLICIES)).toBe(app.get(RATELIMIT));
    expect(app.get(RATELIMIT).has('a')).toBe(true);
  });

  it('names ratelimit.drivers.redis.url when the redis store has no url', async () => {
    const err = await bootError({ store: 'redis' });
    expect(err.context.key).toBe('ratelimit.drivers.redis.url');
  });

  it('names ratelimit.store for an unknown store', async () => {
    const err = await bootError({ store: 'carrier-pigeon' });
    expect(err.context.key).toBe('ratelimit.store');
    expect(err.message).toContain('"ratelimit.store"');
  });

  it('names the policy key for a token bucket on the cache store, and for a missing store', async () => {
    const err = await bootError({ store: 'cache', policies: { 'api.default': { limit: 600, window: '1m', burst: 100, algorithm: 'token-bucket' } } }, [cacheProvider]);
    expect(err.context.key).toBe('ratelimit.policies.api.default.algorithm');
    const other = await bootError({ policies: { p: { limit: 1, window: '1m', store: 'nowhere' } } });
    expect(other.context.key).toBe('ratelimit.policies.p.store');
  });

  it('names the policy key of a bad policy', async () => {
    const err = await bootError({ policies: { p: { limit: 1, window: '1m', burst: 3 } } });
    expect(err.context.key).toBe('ratelimit.policies.p.burst');
  });

  it('schedules ratelimit.sweep for the database store when queue is installed', async () => {
    await boot({ store: 'database', policies: { p: { limit: 1, window: '1m' } } }, [dbProvider, queueProvider], {
      db: { driver: 'pglite' },
      queue: { outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
    });
    expect(registeredSchedules().map((s) => s.name)).toContain('ratelimit.sweep');
    for (const app of opened.splice(0)) await app.shutdown();
    expect(registeredSchedules().map((s) => s.name)).not.toContain('ratelimit.sweep');
  });

  it('keeps ratelimit.sweep for the second app when the first app stops', async () => {
    const ratelimit = { store: 'database', policies: { p: { limit: 1, window: '1m' } } };
    const config = { db: { driver: 'pglite' }, queue: { outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } } };
    const first = await boot(ratelimit, [dbProvider, queueProvider], config);
    await boot(ratelimit, [dbProvider, queueProvider], config);
    opened.splice(opened.indexOf(first), 1);
    await first.shutdown();
    expect(registeredSchedules().map((s) => s.name)).toContain('ratelimit.sweep');
  });

  it('names the parent key of a quota whose parent is not configured', async () => {
    const err = await bootError({ quotas: { 'exports.daily': { window: 'day', limit: 2, parent: 'exports.group' } } }, [dbProvider], { db: { driver: 'pglite' } });
    expect(err.context.key).toBe('ratelimit.quotas.exports.daily.parent');
  });

  it('names the limit key of a config limit when the config module is not bound', async () => {
    const err = await bootError({ quotas: { 'exports.daily': { window: 'day', limit: { config: 'hard_limit.exports' } } } }, [dbProvider], { db: { driver: 'pglite' } });
    expect(err.context.key).toBe('ratelimit.quotas.exports.daily.limit');
  });

  it('binds QUOTAS and schedules ratelimit.sweep for quotas alone', async () => {
    const app = await boot({ quotas: { 'exports.daily': { window: 'day', limit: 2 } } }, [dbProvider, queueProvider], {
      db: { driver: 'pglite' },
      queue: { outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
    });
    expect(app.get(QUOTAS).any()).toBe(true);
    expect(quotaHolder(app)).toHaveProperty('reserve');
    expect(registeredSchedules().map((s) => s.name)).toContain('ratelimit.sweep');
  });

  it('selects the database store by default when db is bound', async () => {
    const app = await boot({ policies: { a: { limit: 1, window: '1m' } } }, [dbProvider], { db: { driver: 'pglite' } });
    expect(app.get(RATE_STORES).driver().name).toBe('database');
    expect(app.get(RATELIMIT).policy('a').store).toBe('database');
  });

  it('selects the memory store by default when db is not bound', async () => {
    const app = await boot({});
    expect(app.get(RATE_STORES).driver().name).toBe('memory');
  });

  it('fails boot with kernel.driver.local for the memory store in a deployed env', async () => {
    const app = createApp({
      providers: [httpProvider, fixedSizingProvider, ratelimitProvider],
      config: { ratelimit: { store: 'memory' }, kernel: { deployedEnvs: ['production'] } },
      env: 'production',
      logger: quiet,
    });
    opened.push(app);
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'kernel.driver.local', context: { module: 'ratelimit', key: 'ratelimit.store', envFile: '.env.production' } });
  });
});

describe('route rateLimit with a policy, per algorithm', () => {
  const policies = {
    fixed: { limit: 2, window: '1m', algorithm: 'fixed-window' },
    sliding: { limit: 2, window: '1m', algorithm: 'sliding-window' },
    bucket: { limit: 60, window: '1m', burst: 2, algorithm: 'token-bucket' },
  };

  for (const [name, waitSeconds] of [
    ['fixed', '60'],
    ['sliding', '90'],
    ['bucket', '1'],
  ] as const) {
    it(`${name}: refuses the third request with 429, Retry-After and X-RateLimit-*`, async () => {
      const app = await boot({ store: 'fake', policies });
      const hono = buildHonoApp(app, [routes((r) => r.post('/sign-in', () => 'ok', { rateLimit: name }))]);
      const send = (ip: string) => hono.request('/sign-in', { method: 'POST' }, { lwRemoteAddr: ip });
      const first = await send('203.0.113.1');
      expect(first.status).toBe(200);
      expect(first.headers.get('x-ratelimit-limit')).toBe('2');
      expect(first.headers.get('x-ratelimit-remaining')).toBe('1');
      expect(Number(first.headers.get('x-ratelimit-reset'))).toBeGreaterThanOrEqual(1_800_000_000);
      expect((await send('203.0.113.1')).status).toBe(200);
      const third = await send('203.0.113.1');
      expect(third.status).toBe(429);
      expect(third.headers.get('retry-after')).toBe(waitSeconds);
      expect(third.headers.get('x-ratelimit-remaining')).toBe('0');
      expect(await third.json()).toEqual({ error: { code: 'ratelimit.limited', message: 'Too many requests' } });
      expect((await send('203.0.113.2')).status).toBe(200);
      await clock.advance(120_000);
      expect((await send('203.0.113.1')).status).toBe(200);
    });
  }

  it('answers 429 on a store outage for a deny policy and passes for an allow policy', async () => {
    const app = await boot({ store: 'fake', policies: { 'auth.sign-in': { limit: 5, window: '1m' }, open: { limit: 5, window: '1m' } } });
    (app.get(RATE_STORES).driver('fake') as FakeRateStoreDriver).down = true;
    const hono = buildHonoApp(app, [
      routes((r) => {
        r.post('/sign-in', () => 'ok', { rateLimit: 'auth.sign-in' });
        r.get('/open', () => 'ok', { rateLimit: 'open' });
      }),
    ]);
    const refused = await hono.request('/sign-in', { method: 'POST' }, { lwRemoteAddr: '203.0.113.9' });
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect((await hono.request('/open', {}, { lwRemoteAddr: '203.0.113.9' })).status).toBe(200);
  });

  it('keys a user policy by the actor, after the guards', async () => {
    const app = await boot({ store: 'fake', policies: { 'per-user': { limit: 1, window: '1m', by: ['user'] } } });
    const guard: Middleware = async (ctx, next) => {
      ctx.actor = { id: ctx.req.headers.get('x-user') ?? 'anon', userId: ctx.req.headers.get('x-user') ?? 'anon' };
      return next();
    };
    app.instance(HTTP_GUARDS, [() => ({ middleware: guard, enforces: ['auth'] })]);
    const hono = buildHonoApp(app, [routes((r) => r.get('/me', () => 'ok', { auth: 'session', rateLimit: 'per-user' }))]);
    const as = (user: string) => hono.request('/me', { headers: { 'x-user': user } });
    expect((await as('u1')).status).toBe(200);
    expect((await as('u1')).status).toBe(429);
    expect((await as('u2')).status).toBe(200);
  });
});

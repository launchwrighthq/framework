import { cacheProvider } from '@launchwrighthq/cache';
import { ACCOUNT_FOLD_HOOKS, DB, dbProvider, FoldHookRegistry } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, BootError, createApp, createContainer, jsonLogger, provider } from '@launchwrighthq/kernel';
import { FakeCacheDriver } from '@launchwrighthq/cache';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AD_PIXELS,
  AdPixelManager,
  ANALYTICS,
  analyticsConfig,
  analyticsProvider,
  analyticsTables,
  FakePixelDriver,
  MetaCapiPixelDriver,
  rollupJob,
} from '../../src/index.mts';
import { contractEvent } from '../../src/testing/index.mts';
import { loadFixture, recordedFetch } from '../support/recorded.mts';
import { T1 } from '../support/setup.mts';

const silent = jsonLogger({ write: () => undefined });

async function boot(analytics: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const app = createApp({
    providers: [dbProvider, cacheProvider, analyticsProvider],
    config: { db: { driver: 'pglite', ...extra }, cache: { default: 'memory' }, analytics },
    env: 'local',
    logger: silent,
  });
  await app.boot();
  return app;
}

/** Apps that a test boots with the queue; `afterEach` stops each one the test did not stop. */
const queued: App[] = [];
afterEach(async () => {
  for (const app of queued.splice(0)) await app.shutdown();
});

async function bootWithQueue(analytics: Record<string, unknown>): Promise<App> {
  const app = createApp({
    providers: [dbProvider, cacheProvider, queueProvider, analyticsProvider],
    config: { db: { driver: 'pglite' }, cache: { default: 'memory' }, analytics },
    env: 'local',
    logger: silent,
  });
  await app.boot();
  queued.push(app);
  return app;
}

async function bootError(analytics: Record<string, unknown>): Promise<BootError> {
  const err = await boot(analytics).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('analyticsProvider', () => {
  it('binds ANALYTICS and AD_PIXELS, and writes through the table map', async () => {
    const app = await boot({}, { tables: { analytics: { events: 'app_events' } } });
    const db = app.get(DB);
    expect(db.tableName('analytics', 'events')).toBe('app_events');
    await createTables(db, analyticsTables);
    const row = await app.get(ANALYTICS).track('page.view', { path: '/' }, { userId: 'u1', tenantId: T1 });
    expect(row.name).toBe('page.view');
    const stored = (await db.execute(sql`select count(*)::int as n from app_events`)) as unknown as { rows: Array<{ n: number }> };
    expect(stored.rows[0]?.n).toBe(1);
    expect(app.get(ANALYTICS).pixels).toBe(app.get(AD_PIXELS));
    expect(app.get(AD_PIXELS).driver()).toBeInstanceOf(FakePixelDriver);
    expect(await app.get(ANALYTICS).presence.beat({ userId: 'u1', tenantId: T1 })).toBe(true);
    expect(app.bindings().find((b) => b.token === 'analytics')).toMatchObject({ boundBy: 'analytics', lifetime: 'singleton' });
    await app.shutdown();
  });

  it('fails boot with BootError that names a missing pixel driver key and the env file', async () => {
    const err = await bootError({ pixels: { drivers: { 'meta-capi': { accessToken: 'x' } } } });
    expect(err.context).toMatchObject({ module: 'analytics.pixels', key: 'analytics.pixels.drivers.meta-capi.pixelId', envFile: '.env.local' });
    expect(err.message).toContain('analytics.pixels.drivers.meta-capi.pixelId');
    const tiktok = await bootError({ pixels: { drivers: { tiktok: { pixelCode: 'CABCDEFGHIJ1234567890' } } } });
    expect(tiktok.context.key).toBe('analytics.pixels.drivers.tiktok.accessToken');
  });

  it('fails boot in GA4 server mode when no ga4 tag has an API secret', async () => {
    const err = await bootError({ ga4: { mode: 'server', measurementId: 'G-ABC123XYZ9', drivers: { fake: {} } } });
    expect(err).toMatchObject({ code: 'analytics.ga4.secret', context: { module: 'analytics', key: 'analytics.ga4.tags', envFile: '.env.local' } });
    const ok = await boot({ ga4: { mode: 'server', measurementId: 'G-ABC123XYZ9', drivers: { fake: { apiSecret: 'fake-secret' } } } });
    await ok.shutdown();
  });

  it('fails boot for an unknown pixel driver, a bad analytics key and an unknown cache driver', async () => {
    expect((await bootError({ pixels: { default: 'snap' } })).context.key).toBe('analytics.pixels.default');
    const bad = await bootError({ presence: { slotMs: 5 } });
    expect(bad.message).toMatch(/analytics\.presence\.slotMs/);
    const cache = await boot({ cache: 'nope' }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(cache).toBeInstanceOf(BootError);
    expect(cache).toMatchObject({ context: { module: 'analytics', key: 'analytics.cache', envFile: '.env.local' } });
  });

  it('registers the fold hook of analytics when the app binds the account fold hooks', async () => {
    const hooks = new FoldHookRegistry();
    const authHooks = provider({
      name: 'auth-hooks',
      register(app) {
        app.instance(ACCOUNT_FOLD_HOOKS, hooks);
      },
    });
    const app = createApp({
      providers: [dbProvider, cacheProvider, authHooks, analyticsProvider],
      config: { db: { driver: 'pglite' }, cache: { default: 'memory' } },
      env: 'local',
      logger: silent,
    });
    await app.boot();
    expect(hooks.list().map((h) => h.module)).toEqual(['analytics']);
    await app.shutdown();
  });

  it('keeps the stats schedules of one app when another app stops', async () => {
    const stats = { cron: '5 * * * *', snapshotsCron: '7 0 * * *' };
    await bootWithQueue({ stats });
    const other = await bootWithQueue({ stats });
    queued.splice(queued.indexOf(other), 1);
    await other.shutdown();
    expect(registeredSchedules().filter((s) => s.name.startsWith('analytics.')).map((s) => [s.name, s.cron])).toEqual([
      ['analytics.stats', stats.cron],
      ['analytics.snapshots', stats.snapshotsCron],
    ]);
  });

  it('fails at createApp when the cache provider is missing', () => {
    let error: unknown;
    try {
      createApp({ providers: [dbProvider, analyticsProvider], config: { db: { driver: 'pglite' } }, logger: silent });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'kernel.provider.missing', context: { module: 'analytics', missing: 'cache' } });
  });

  it('runs the rollup job from a container, from the previous bucket to now by default', async () => {
    const app = await boot();
    await createTables(app.get(DB), analyticsTables);
    const a = app.get(ANALYTICS);
    await a.track('page.view', {}, { userId: 'u1', tenantId: T1 }, new Date('2026-11-11T08:30:00Z'));
    await a.track('page.view', {}, { userId: 'u1', tenantId: T1 }, new Date('2026-11-11T09:10:00Z'));
    expect(rollupJob.kind).toBe('analytics.rollup');
    const r = await rollupJob.handle({}, app, new Date('2026-11-11T09:20:00Z'));
    expect(r).toMatchObject({ bucket: 'hour', from: new Date('2026-11-11T08:00:00Z'), to: new Date('2026-11-11T10:00:00Z'), rows: 2 });
    const day = await rollupJob.handle({ bucket: 'day', from: '2026-11-11T00:00:00Z', to: '2026-11-12T00:00:00Z', tenantId: T1 }, app);
    expect(day.rows).toBe(1);
    expect(() => rollupJob.schema.parse({ bucket: 'week' })).toThrow();
    await app.shutdown();
  });
});

describe('AdPixelManager', () => {
  function manager(drivers: Record<string, Record<string, unknown>>, cache = new FakeCacheDriver()) {
    const cfg = analyticsConfig.parse({ pixels: { drivers } }).pixels;
    const fx = loadFixture('meta-capi');
    const rec = recordedFetch(fx);
    return { m: new AdPixelManager(cfg, createContainer(), { cache, fetch: rec.fetch }), rec, fx };
  }

  it('sends one event to every configured driver, and skips an event id that a driver already took', async () => {
    const fx = loadFixture('meta-capi');
    const { m, rec } = manager({ 'meta-capi': fx.config, fake: {} });
    expect(m.driver('meta-capi')).toBeInstanceOf(MetaCapiPixelDriver);
    const first = await m.send(contractEvent());
    expect(first.map((r) => [r.driver, r.ok, r.skipped])).toEqual([
      ['meta-capi', true, undefined],
      ['fake', true, undefined],
    ]);
    const again = await m.send(contractEvent());
    expect(again.every((r) => r.skipped === 'duplicate')).toBe(true);
    expect(rec.calls).toHaveLength(1);
    expect((m.driver('fake') as FakePixelDriver).sent).toHaveLength(1);
  });

  it('sends again after a failed send, and only to the drivers that `only` names', async () => {
    const { m } = manager({ fake: { statuses: { 'evt-contract-0001': 503 } } });
    const failed = await m.send(contractEvent());
    expect(failed[0]).toMatchObject({ ok: false, status: 503 });
    expect(failed[0]?.retry).toBe(true);
    const retried = await m.send(contractEvent());
    expect(retried[0]?.skipped).toBeUndefined();
    expect(await m.send(contractEvent(), [])).toEqual([]);
  });

  it('sends to no driver when one driver refuses the event', async () => {
    const google = loadFixture('google');
    const { m } = manager({ fake: {}, google: google.config });
    await expect(m.send(contractEvent({ user: { email: 'a@b.c' } }))).rejects.toMatchObject({ code: 'analytics.pixel.invalid' });
    expect((m.driver('fake') as FakePixelDriver).sent).toHaveLength(0);
  });
});

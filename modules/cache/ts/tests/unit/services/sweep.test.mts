import { DB, type Db, dbProvider } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import { type App, BootError, createApp, jsonLogger, type Provider } from '@launchwrighthq/kernel';
import { leader, queueProvider, registeredSchedules, standaloneContext } from '@launchwrighthq/queue';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { SWEEP_LOCK, sweepExclusive, sweepJob } from '../../../src/jobs/sweep.job.mts';
import { CACHE, cacheEntries, cacheProvider, DatabaseCacheDriver, sweepExpired } from '../../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });

/** Inserts `n` rows of tenant `tenant` that expired a minute ago. */
async function expiredRows(db: Db, tenant: string, n: number): Promise<void> {
  await db.execute(sql`
    insert into ${cacheEntries} (tenant, key, value, expires_at)
    select ${tenant}, 'old:' || g, '1'::jsonb, now() - interval '1 minute' from generate_series(1, ${n}::int) g`);
}

async function count(db: Db): Promise<number> {
  const res = (await db.execute(sql`select count(*)::int as n from ${cacheEntries}`)) as unknown as { rows: Array<{ n: number }> };
  return Number(res.rows[0]?.n);
}

describe('sweepExpired', () => {
  it('deletes only the expired rows of every tenant, in batches', async () => {
    const db = await createTestDb([cacheEntries]);
    try {
      await expiredRows(db, '', 7);
      await expiredRows(db, 't2', 4);
      const live = new DatabaseCacheDriver({}, db);
      await live.set('forever', 1);
      await live.set('later', 2, 60_000);
      expect(await sweepExpired(db, { batch: 3 })).toBe(11);
      expect(await count(db)).toBe(2);
      expect(await live.get('forever')).toBe(1);
      expect(await live.get('later')).toBe(2);
      expect(await sweepExpired(db, { batch: 3 })).toBe(0);
    } finally {
      await db.close();
    }
  });

  it('stops between batches when the signal aborts', async () => {
    const db = await createTestDb([cacheEntries]);
    try {
      await expiredRows(db, '', 5);
      const ctl = new AbortController();
      ctl.abort();
      expect(await sweepExpired(db, { batch: 2, signal: ctl.signal })).toBe(0);
      expect(await count(db)).toBe(5);
    } finally {
      await db.close();
    }
  });

  it('skips the run while another holder has leader lock cache.sweep', async () => {
    const db = await createTestDb([cacheEntries]);
    try {
      await expiredRows(db, '', 2);
      const other = leader(SWEEP_LOCK, db);
      expect(await other.acquire()).toBe(true);
      expect(await sweepExclusive(db, { batch: 10 })).toEqual({ ran: false, deleted: 0 });
      expect(await count(db)).toBe(2);
      await other.release();
      expect(await sweepExclusive(db, { batch: 10 })).toEqual({ ran: true, deleted: 2 });
    } finally {
      await db.close();
    }
  });
});

describe('cacheProvider with the database driver', () => {
  let booted: App | undefined;
  afterEach(async () => {
    await booted?.shutdown();
    booted = undefined;
  });

  async function boot(providers: Provider[], cache: Record<string, unknown>): Promise<App> {
    const app = createApp({ providers, config: { db: { driver: 'pglite' }, cache }, env: 'local', logger: silent });
    await app.boot();
    booted = app;
    return app;
  }

  it('stores values in cache_entries and schedules cache.sweep through the queue', async () => {
    const app = await boot([dbProvider, cacheProvider, queueProvider], { default: 'database', drivers: { database: { sweepCron: '*/10 * * * *' } } });
    await createTables(app.get(DB), [cacheEntries]);
    const cache = app.get(CACHE);
    expect(cache.driver().name).toBe('database');
    await cache.set('k', { v: 1 });
    expect(await cache.get('k')).toEqual({ v: 1 });
    expect(registeredSchedules().find((s) => s.name === 'cache.sweep')).toMatchObject({ cron: '*/10 * * * *', def: sweepJob });

    await expiredRows(app.get(DB), '', 3);
    const ctx = standaloneContext({ id: 'j1', kind: 'cache.sweep', attempts: 1, maxAttempts: 3, tenantId: null, container: app, log: silent });
    await sweepJob.handle(undefined, ctx);
    expect(await count(app.get(DB))).toBe(1);

    await app.shutdown();
    booted = undefined;
    expect(registeredSchedules().some((s) => s.name === 'cache.sweep')).toBe(false);
  });

  it('does not schedule cache.sweep without the queue provider', async () => {
    await boot([dbProvider, cacheProvider], { default: 'database' });
    expect(registeredSchedules().some((s) => s.name === 'cache.sweep')).toBe(false);
  });

  it('does not schedule cache.sweep without the database driver', async () => {
    await boot([dbProvider, cacheProvider, queueProvider], { default: 'memory' });
    expect(registeredSchedules().some((s) => s.name === 'cache.sweep')).toBe(false);
  });

  it('fails boot with BootError that names the key of a bad sweep cron', async () => {
    const err = await boot([dbProvider, cacheProvider, queueProvider], { default: 'database', drivers: { database: { sweepCron: 'not a cron' } } }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).context).toMatchObject({ module: 'cache', key: 'cache.drivers.database.sweepCron' });
  });

  it('fails boot with BootError when the app has no db module', async () => {
    const err = await boot([cacheProvider], { default: 'database' }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).message).toContain('cache.drivers.database');
  });
});

describe('cacheProvider in two apps of one process', () => {
  const apps: App[] = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.shutdown();
  });

  async function bootApp(): Promise<App> {
    const cache = { default: 'database', drivers: { database: { sweepCron: '*/10 * * * *' } } };
    const app = createApp({ providers: [dbProvider, cacheProvider, queueProvider], config: { db: { driver: 'pglite' }, cache }, env: 'local', logger: silent });
    apps.push(app);
    await app.boot();
    return app;
  }

  it('keeps cache.sweep for the second app when the first app stops', async () => {
    const first = await bootApp();
    await bootApp();
    apps.splice(apps.indexOf(first), 1);
    await first.shutdown();
    expect(registeredSchedules().some((s) => s.name === 'cache.sweep')).toBe(true);
  });
});

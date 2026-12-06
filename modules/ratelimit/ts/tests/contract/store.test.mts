// The rate store contract on the stores of this process: memory, fake, redis and cache on
// ioredis-mock, and database on PGlite. tests/integration/drivers/store/stores.test.mts runs it on
// the real Redis and Postgres of lw test.
import { randomUUID } from 'node:crypto';
import { MemoryCacheDriver, RedisCacheDriver } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { runContract } from '@launchwrighthq/kernel/testing';
import { Redis } from 'ioredis';
import RedisMock from 'ioredis-mock';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CacheRateStoreDriver,
  DatabaseRateStoreDriver,
  FakeRateStoreDriver,
  MemoryRateStoreDriver,
  ratelimitTables,
  RedisRateStoreDriver,
  type RateStoreDriver,
  type Step,
} from '../../src/index.mts';
import { rateStoreContract } from '../../src/testing/index.mts';

runContract(rateStoreContract, () => new MemoryRateStoreDriver());
runContract(rateStoreContract, () => new FakeRateStoreDriver());
runContract(rateStoreContract, () => new CacheRateStoreDriver(new MemoryCacheDriver()));

describe('redis store on ioredis-mock', () => {
  const mock = new RedisMock() as unknown as Redis;
  mock.setMaxListeners(0);
  afterAll(() => mock.disconnect());
  runContract(rateStoreContract, () => new RedisRateStoreDriver({ url: 'redis://mock', prefix: `mock:${randomUUID()}:` }, mock));
});

describe('cache store on the redis cache driver (ioredis-mock)', () => {
  const mock = new RedisMock() as unknown as Redis;
  mock.setMaxListeners(0);
  afterAll(() => mock.disconnect());
  runContract(rateStoreContract, () => new CacheRateStoreDriver(new RedisCacheDriver({ url: 'redis://mock', prefix: `cache:${randomUUID()}:` }, mock)));
});

describe('database store on PGlite', () => {
  let db: Db;
  beforeAll(async () => {
    db = await createTestDb(ratelimitTables);
  });
  afterAll(async () => {
    await db.close();
  });
  runContract(rateStoreContract, () => new DatabaseRateStoreDriver(db));
});

// The refund and the anchored window on every store that has the capability.
describe('store refund and anchored window', () => {
  const T0 = 1_800_000_000_000;
  const fixed: Step = { algorithm: 'fixed-window', limit: 2, windowMs: 1_000, capacity: 2, cost: 1 };
  const bucket: Step = { algorithm: 'token-bucket', limit: 1, windowMs: 1_000, capacity: 2, cost: 1 };
  const anchored: Step = { ...fixed, anchor: 'first-hit' };
  const redisMock = new RedisMock() as unknown as Redis;
  redisMock.setMaxListeners(0);
  let db: Db;
  beforeAll(async () => {
    db = await createTestDb(ratelimitTables);
  });
  afterAll(async () => {
    redisMock.disconnect();
    await db.close();
  });
  const stores: Array<[string, () => RateStoreDriver]> = [
    ['memory', () => new MemoryRateStoreDriver()],
    ['fake', () => new FakeRateStoreDriver()],
    ['cache', () => new CacheRateStoreDriver(new MemoryCacheDriver())],
    ['redis', () => new RedisRateStoreDriver({ url: 'redis://mock', prefix: `refund:${randomUUID()}:` }, redisMock)],
    ['database', () => new DatabaseRateStoreDriver(db)],
  ];

  it.each(stores)('%s gives a window take back only into its own window', async (_name, make) => {
    const d = make();
    expect(d.supports('refund')).toBe(true);
    const key = `rl:refund:${randomUUID()}`;
    const first = await d.take(key, fixed, T0 + 100);
    await d.take(key, fixed, T0 + 200);
    expect(await d.refund!(key, fixed, first.state.start, T0 + 300)).toBe(true);
    expect((await d.take(key, fixed, T0 + 400)).ok).toBe(true);
    expect((await d.take(key, fixed, T0 + 500)).ok).toBe(false);
    await d.take(key, fixed, T0 + 1_100);
    expect(await d.refund!(key, fixed, first.state.start, T0 + 1_200)).toBe(false);
  });

  it.each(stores.filter(([n]) => n !== 'cache'))('%s gives tokens back to a token bucket up to its capacity', async (_name, make) => {
    const d = make();
    const key = `rl:refund:${randomUUID()}`;
    await d.take(key, bucket, T0);
    await d.take(key, bucket, T0);
    expect(await d.refund!(key, bucket, T0, T0)).toBe(true);
    expect(await d.refund!(key, bucket, T0, T0)).toBe(true);
    expect(await d.refund!(key, bucket, T0, T0)).toBe(true);
    expect([(await d.take(key, bucket, T0)).ok, (await d.take(key, bucket, T0)).ok, (await d.take(key, bucket, T0)).ok]).toEqual([true, true, false]);
  });

  it.each(stores.filter(([n]) => n === 'memory' || n === 'fake'))('%s runs a fixed window anchored at the first take', async (_name, make) => {
    const d = make();
    expect(d.supports('anchored')).toBe(true);
    const key = `rl:anchored:${randomUUID()}`;
    expect((await d.take(key, anchored, T0 + 900)).ok).toBe(true);
    expect((await d.take(key, anchored, T0 + 950)).ok).toBe(true);
    expect((await d.take(key, anchored, T0 + 1_100)).ok).toBe(false);
    expect((await d.take(key, anchored, T0 + 1_900)).ok).toBe(true);
  });

  it('runs an anchored window of the database store on the database clock', async () => {
    const d = new DatabaseRateStoreDriver(db);
    expect(d.supports('anchored')).toBe(true);
    const key = `rl:anchored:${randomUUID()}`;
    const step: Step = { ...anchored, windowMs: 60_000 };
    // The app time is 0: the window start comes from the database clock, not from it.
    const first = await d.take(key, step, 0);
    expect(first.ok).toBe(true);
    expect(first.state.start).toBeGreaterThan(0);
    expect((await d.take(key, step, 0)).ok).toBe(true);
    const third = await d.take(key, step, 0);
    expect(third.ok).toBe(false);
    expect(third.state.start).toBe(first.state.start);
  });

  it('counts a database take whose clock is older than the open window', async () => {
    // A take that waited on the row lock keeps the clock of its transaction start, which can fall
    // before the window that the lock holder opened. Moving the start 30 s ahead stages that state.
    const d = new DatabaseRateStoreDriver(db);
    const key = `rl:anchored:${randomUUID()}`;
    const step: Step = { ...anchored, windowMs: 60_000 };
    const first = await d.take(key, step, 0);
    await d.take(key, step, 0);
    await db.execute(sql`update ratelimit_buckets set start = start + 30000 where key = ${key}`);
    const third = await d.take(key, step, 0);
    expect(third.ok).toBe(false);
    expect(third.state.start).toBe(first.state.start + 30_000);
  });
});

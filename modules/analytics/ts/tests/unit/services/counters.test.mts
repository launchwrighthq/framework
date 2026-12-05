import { GuardedCacheDriver, NoneCacheDriver } from '@launchwrighthq/cache';
import { jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Actor, CacheCounters, CachePresence } from '../../../src/index.mts';
import { type Setup, setup, T1, T2 } from '../../support/setup.mts';

let s: Setup;
const ann: Actor = { userId: 'ann', tenantId: T1 };

beforeEach(async () => {
  s = await setup({ presence: { slotMs: 60_000, maxTtlMs: 300_000 } });
});
afterEach(async () => s.db.close());

describe('counters', () => {
  it('counts in each window, per tenant and for the whole app', async () => {
    const c = s.analytics.counters;
    expect(await c.incr('signups')).toEqual({ minute: 1, hour: 1, day: 1 });
    await c.incr('signups', { by: 2 });
    await c.incr('signups', { tenantId: T1 });
    s.clock.now += 60_000;
    expect(await c.incr('signups')).toEqual({ minute: 1, hour: 4, day: 4 });
    expect(await c.get('signups', 'minute')).toBe(1);
    expect(await c.get('signups', 'hour')).toBe(4);
    expect(await c.get('signups', 'hour', { tenantId: T1 })).toBe(1);
    expect(await c.get('signups', 'hour', { tenantId: T2 })).toBe(0);
  });

  it('gives a series of the last windows, oldest first, with 0 for an empty window', async () => {
    const c = s.analytics.counters;
    await c.incr('views');
    s.clock.now += 120_000;
    await c.incr('views', { by: 3 });
    expect((await c.series('views', 'minute', 3)).map((p) => [p.bucketStart.toISOString(), p.count])).toEqual([
      ['2026-11-11T10:00:00.000Z', 1],
      ['2026-11-11T10:01:00.000Z', 0],
      ['2026-11-11T10:02:00.000Z', 3],
    ]);
    await expect(c.series('views', 'minute', 49)).rejects.toMatchObject({ code: 'analytics.counter.size' });
    await expect(c.get('views', 'week' as never)).rejects.toMatchObject({ code: 'analytics.counter.window' });
  });

  it('gives null per window on a cache outage, and counts only the configured windows', async () => {
    // The cache manager gives analytics a guarded driver: an outage is a miss, never an error.
    const guarded = new GuardedCacheDriver(s.cache, { log: jsonLogger({ write: () => undefined }) });
    s.cache.down = true;
    expect(await new CacheCounters(guarded, { windows: ['minute', 'day'], keep: 24 }).incr('x')).toEqual({ minute: null, day: null });
    expect(await new CachePresence(guarded, { slotMs: 60_000, maxTtlMs: 300_000 }).beat(ann)).toBe(false);
    const none = new CacheCounters(new NoneCacheDriver(), { windows: ['hour'], keep: 24 });
    expect(await none.incr('x')).toEqual({ hour: null });
    expect(await none.get('x', 'hour')).toBe(0);
  });
});

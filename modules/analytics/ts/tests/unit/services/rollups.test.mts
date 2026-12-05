import { z } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Actor, analyticsRollups, AnalyticsService, bucketCeil, bucketStart } from '../../../src/index.mts';
import { type Setup, setup, T1, T2 } from '../../support/setup.mts';

let s: Setup;
const a: Actor = { userId: 'u1', tenantId: T1 };
const b: Actor = { userId: 'u2', tenantId: T2 };
const at = (iso: string) => new Date(iso);

async function rollupRows() {
  const r = analyticsRollups;
  const rows = await s.db.select().from(r).orderBy(r.tenantId, r.name, r.bucketStart, r.dimsHash);
  return rows.map((x) => ({ tenant_id: x.tenantId, name: x.name, bucket: x.bucket, bucket_start: x.bucketStart, dims: x.dims, count: x.count }));
}

beforeEach(async () => {
  s = await setup();
  s.analytics.defineTrackedEvent('order.paid', z.object({ plan: z.string(), amount: z.number() }), { dims: ['plan'] });
  await s.analytics.track('page.view', {}, a, at('2026-11-11T08:05:00Z'));
  await s.analytics.track('page.view', {}, a, at('2026-11-11T08:59:59Z'));
  await s.analytics.track('page.view', {}, a, at('2026-11-11T09:00:00Z'));
  await s.analytics.track('page.view', {}, b, at('2026-11-11T08:30:00Z'));
  await s.analytics.track('order.paid', { plan: 'pro', amount: 9 }, a, at('2026-11-11T08:10:00Z'));
  await s.analytics.track('order.paid', { plan: 'pro', amount: 19 }, a, at('2026-11-11T08:20:00Z'));
  await s.analytics.track('order.paid', { plan: 'free', amount: 0 }, a, at('2026-11-11T08:40:00Z'));
  await s.analytics.track('page.view', {}, a, at('2026-11-10T23:59:00Z'));
});
afterEach(async () => s.db.close());

describe('bucket math', () => {
  it('aligns to UTC hours and days', () => {
    expect(bucketStart(at('2026-11-11T08:59:59.999Z'), 'hour')).toEqual(at('2026-11-11T08:00:00Z'));
    expect(bucketCeil(at('2026-11-11T08:00:00.001Z'), 'hour')).toEqual(at('2026-11-11T09:00:00Z'));
    expect(bucketCeil(at('2026-11-11T08:00:00Z'), 'hour')).toEqual(at('2026-11-11T08:00:00Z'));
    expect(bucketStart(at('2026-11-11T23:30:00Z'), 'day')).toEqual(at('2026-11-11T00:00:00Z'));
  });
});

describe('rollup', () => {
  it('counts a total and one row per dims value per tenant, name and hour, over whole buckets', async () => {
    const r = await s.analytics.rollup(at('2026-11-11T08:15:00Z'), at('2026-11-11T08:45:00Z'), 'hour');
    expect(r).toMatchObject({ bucket: 'hour', from: at('2026-11-11T08:00:00Z'), to: at('2026-11-11T09:00:00Z'), rows: 5 });
    const rows = (await rollupRows()).map((x) => [x.tenant_id, x.name, x.bucket_start.toISOString(), x.dims, Number(x.count)]);
    expect(rows).toHaveLength(5);
    expect(rows).toEqual(
      expect.arrayContaining([
        [T1, 'order.paid', '2026-11-11T08:00:00.000Z', {}, 3],
        [T1, 'order.paid', '2026-11-11T08:00:00.000Z', { plan: 'pro' }, 2],
        [T1, 'order.paid', '2026-11-11T08:00:00.000Z', { plan: 'free' }, 1],
        [T1, 'page.view', '2026-11-11T08:00:00.000Z', {}, 2],
        [T2, 'page.view', '2026-11-11T08:00:00.000Z', {}, 1],
      ]),
    );
  });

  it('is idempotent: a second run gives the same rows, and a late event updates the count', async () => {
    await s.analytics.rollup(at('2026-11-11T00:00:00Z'), at('2026-11-12T00:00:00Z'), 'hour');
    const first = await rollupRows();
    await s.analytics.rollup(at('2026-11-11T00:00:00Z'), at('2026-11-12T00:00:00Z'), 'hour');
    expect(await rollupRows()).toEqual(first);
    await s.analytics.track('page.view', {}, a, at('2026-11-11T09:30:00Z'));
    await s.analytics.rollup(at('2026-11-11T09:00:00Z'), at('2026-11-11T10:00:00Z'), 'hour');
    const nine = (await rollupRows()).find((x) => x.tenant_id === T1 && x.name === 'page.view' && x.bucket_start.toISOString() === '2026-11-11T09:00:00.000Z');
    expect(Number(nine?.count)).toBe(2);
    expect(await rollupRows()).toHaveLength(first.length);
  });

  it('counts per UTC day, and only one tenant when asked', async () => {
    await s.analytics.rollup(at('2026-11-10T12:00:00Z'), at('2026-11-11T12:00:00Z'), 'day', { tenantId: T1 });
    const rows = await rollupRows();
    expect(rows.every((x) => x.tenant_id === T1 && x.bucket === 'day')).toBe(true);
    expect(rows.filter((x) => x.name === 'order.paid').map((x) => x.dims)).toEqual(expect.arrayContaining([{}, { plan: 'pro' }, { plan: 'free' }]));
    const views = rows.filter((x) => x.name === 'page.view').map((x) => [x.bucket_start.toISOString(), Number(x.count)]);
    expect(views).toEqual([
      ['2026-11-10T00:00:00.000Z', 1],
      ['2026-11-11T00:00:00.000Z', 3],
    ]);
  });

  it('refuses a bad bucket and a bad range', async () => {
    await expect(s.analytics.rollup(at('2026-11-11T00:00:00Z'), at('2026-11-12T00:00:00Z'), 'week' as never)).rejects.toMatchObject({ code: 'analytics.rollup.bucket' });
    await expect(s.analytics.rollup(at('2026-11-12T00:00:00Z'), at('2026-11-11T00:00:00Z'), 'hour')).rejects.toMatchObject({ code: 'analytics.rollup.range' });
    await expect(s.analytics.rollup(at('2026-11-11T00:00:00Z'), at('2026-11-12T00:00:00Z'), 'hour', { tenantId: 'x' })).rejects.toMatchObject({
      code: 'db.tenant.invalid',
    });
  });
});

describe('series', () => {
  it('sums the rollup rows per bucket, filtered by dims and tenant', async () => {
    await s.analytics.rollup(at('2026-11-11T00:00:00Z'), at('2026-11-12T00:00:00Z'), 'hour');
    const q = { tenantId: T1, name: 'order.paid', bucket: 'hour' as const, from: at('2026-11-11T00:00:00Z'), to: at('2026-11-12T00:00:00Z') };
    expect(await s.analytics.series(q)).toEqual([{ bucketStart: at('2026-11-11T08:00:00Z'), count: 3 }]);
    expect(await s.analytics.series({ ...q, dims: { plan: 'pro' } })).toEqual([{ bucketStart: at('2026-11-11T08:00:00Z'), count: 2 }]);
    expect(await s.analytics.series({ ...q, name: 'page.view' })).toEqual([
      { bucketStart: at('2026-11-11T08:00:00Z'), count: 2 },
      { bucketStart: at('2026-11-11T09:00:00Z'), count: 1 },
    ]);
    expect(await s.analytics.series({ ...q, tenantId: T2 })).toEqual([]);
    expect(await s.analytics.series({ ...q, dims: { plan: 'gold' } })).toEqual([]);
  });

  it('keeps the totals right when a run without the dims definition follows a run with it', async () => {
    await s.analytics.rollup(at('2026-11-11T08:00:00Z'), at('2026-11-11T09:00:00Z'), 'hour');
    const plain = new AnalyticsService({ db: s.db, cache: s.cache, pixels: s.analytics.pixels }, s.cfg);
    await plain.rollup(at('2026-11-11T08:00:00Z'), at('2026-11-11T09:00:00Z'), 'hour');
    const q = { tenantId: T1, name: 'order.paid', bucket: 'hour' as const, from: at('2026-11-11T08:00:00Z'), to: at('2026-11-11T09:00:00Z') };
    expect(await plain.series(q)).toEqual([{ bucketStart: at('2026-11-11T08:00:00Z'), count: 3 }]);
  });
});

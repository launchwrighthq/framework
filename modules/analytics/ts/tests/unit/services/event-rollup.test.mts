import { STATEMENT_BREAKPOINT } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { z } from '@launchwrighthq/kernel';
import { PostgresStatsDriver, StatsEngine, statsTables } from '@launchwrighthq/stats';
import { fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Actor, AnalyticsService, eventRollup, EVENTS_ROLLUP, type SeriesQuery } from '../../../src/index.mts';
import { type Setup, setup, T1, T2 } from '../../support/setup.mts';

let s: Setup;
let stats: StatsEngine;
let analytics: AnalyticsService;
const a: Actor = { userId: 'u1', tenantId: T1 };
const b: Actor = { userId: 'u2', tenantId: T2 };
const at = (iso: string) => new Date(iso);
const hourQuery: SeriesQuery = { tenantId: T1, name: 'order.paid', bucket: 'hour', from: at('2026-11-11T00:00:00Z'), to: at('2026-11-12T00:00:00Z') };

beforeEach(async () => {
  s = await setup({ eventDims: ['plan'] });
  await createTables(s.db, statsTables);
  stats = new StatsEngine({ db: s.db, clock: fakeClock('2026-11-11T10:00:00Z'), driver: () => new PostgresStatsDriver(), defaultDriver: 'postgres', maxDimValues: 1000 });
  stats.register(eventRollup({ key: EVENTS_ROLLUP, dims: s.cfg.eventDims }));
  analytics = new AnalyticsService({ db: s.db, cache: s.cache, pixels: s.analytics.pixels, now: () => s.clock.now, stats }, s.cfg);
  analytics.defineTrackedEvent('order.paid', z.object({ plan: z.string(), amount: z.number() }), { dims: ['plan'] });
  await analytics.track('page.view', {}, a, at('2026-11-11T08:05:00Z'));
  await analytics.track('page.view', {}, a, at('2026-11-11T08:59:59Z'));
  await analytics.track('page.view', {}, a, at('2026-11-11T09:00:00Z'));
  await analytics.track('page.view', {}, b, at('2026-11-11T08:30:00Z'));
  await analytics.track('order.paid', { plan: 'pro', amount: 9 }, a, at('2026-11-11T08:10:00Z'));
  await analytics.track('order.paid', { plan: 'pro', amount: 19 }, a, at('2026-11-11T08:20:00Z'));
  await analytics.track('order.paid', { plan: 'free', amount: 0 }, a, at('2026-11-11T08:40:00Z'));
  await analytics.track('page.view', {}, a, at('2026-11-10T23:59:00Z'));
});
afterEach(async () => s.db.close());

/** The hour series of the seeded events: all paid, paid on plan pro, views, another tenant, an unused plan. */
function hourSeries() {
  return Promise.all([
    analytics.series(hourQuery),
    analytics.series({ ...hourQuery, dims: { plan: 'pro' } }),
    analytics.series({ ...hourQuery, name: 'page.view' }),
    analytics.series({ ...hourQuery, tenantId: T2 }),
    analytics.series({ ...hourQuery, dims: { plan: 'gold' } }),
  ]);
}

const HOUR_SERIES = [
  [{ bucketStart: at('2026-11-11T08:00:00Z'), count: 3 }],
  [{ bucketStart: at('2026-11-11T08:00:00Z'), count: 2 }],
  [
    { bucketStart: at('2026-11-11T08:00:00Z'), count: 2 },
    { bucketStart: at('2026-11-11T09:00:00Z'), count: 1 },
  ],
  [],
  [],
];

describe('series', () => {
  it('counts the events of one name per hour, by a prop dim and per tenant, before any run', async () => {
    expect(await hourSeries()).toEqual(HOUR_SERIES);
  });

  it('counts per UTC day, over the buckets whose start is in the range', async () => {
    const day = { tenantId: T1, name: 'page.view', bucket: 'day' as const, from: at('2026-11-10T00:00:00Z'), to: at('2026-11-12T00:00:00Z') };
    expect(await analytics.series(day)).toEqual([
      { bucketStart: at('2026-11-10T00:00:00Z'), count: 1 },
      { bucketStart: at('2026-11-11T00:00:00Z'), count: 3 },
    ]);
    expect(await analytics.series({ ...day, from: at('2026-11-10T12:00:00Z') })).toEqual([{ bucketStart: at('2026-11-11T00:00:00Z'), count: 3 }]);
    expect(await analytics.series({ ...day, from: at('2026-11-10T12:00:00Z'), to: at('2026-11-10T13:00:00Z') })).toEqual([]);
  });

  it('gives the same numbers from the stored buckets after a run', async () => {
    for (const statement of stats.source(EVENTS_ROLLUP).triggerSql(s.db)?.install.split(STATEMENT_BREAKPOINT) ?? []) await s.db.execute(sql.raw(statement));
    const report = await stats.run(EVENTS_ROLLUP);
    expect(report.rows).toBeGreaterThan(0);
    expect(await hourSeries()).toEqual(HOUR_SERIES);
  });

  it('refuses a bad bucket, a bad range, a bad tenant and a prop outside analytics.eventDims', async () => {
    await expect(analytics.series({ ...hourQuery, bucket: 'week' as never })).rejects.toMatchObject({ code: 'analytics.rollup.bucket' });
    await expect(analytics.series({ ...hourQuery, from: hourQuery.to, to: hourQuery.from })).rejects.toMatchObject({ code: 'analytics.rollup.range' });
    await expect(analytics.series({ ...hourQuery, tenantId: 'x' })).rejects.toMatchObject({ code: 'db.tenant.invalid' });
    await expect(analytics.series({ ...hourQuery, dims: { amount: 9 } })).rejects.toMatchObject({ code: 'analytics.series.dim' });
  });

  it('refuses a series when the service has no stats engine', async () => {
    await expect(s.analytics.series(hourQuery)).rejects.toMatchObject({ code: 'analytics.series.stats' });
  });
});

describe('eventRollup', () => {
  it('keeps only the named events and counts by their props', async () => {
    const paid = stats.register(eventRollup({ key: 'paid-events', names: ['order.paid'], dims: ['plan'] }));
    expect(paid.dims).toEqual(['name', 'plan']);
    const answer = await stats.read(paid, { tenantId: T1, measures: ['events'], from: hourQuery.from, to: hourQuery.to, groupBy: ['name', 'plan'] });
    expect(answer.current).toEqual([
      { name: 'order.paid', plan: 'free', events: 1 },
      { name: 'order.paid', plan: 'pro', events: 2 },
    ]);
  });

  it('refuses more than 3 props, a bad prop name and the prop "name"', () => {
    expect(() => eventRollup({ key: 'x', dims: ['a', 'b', 'c', 'd'] })).toThrow(expect.objectContaining({ code: 'analytics.rollup.dims' }));
    expect(() => eventRollup({ key: 'x', dims: ['a-b'] })).toThrow(expect.objectContaining({ code: 'analytics.rollup.dims' }));
    expect(() => eventRollup({ key: 'x', dims: ['name'] })).toThrow(expect.objectContaining({ code: 'analytics.rollup.dims' }));
  });
});

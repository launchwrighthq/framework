import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyticsEvents, eventsSource, HOUR_MS, RollupEngine, runsOf, statRow } from '../../../src/index.mts';
import { type Setup, setup, T1, T2 } from '../../support/setup.mts';

let s: Setup;
let clock: FakeClock;
let engine: RollupEngine;

beforeEach(async () => {
  s = await setup();
  clock = fakeClock('2026-11-11T10:30:00Z');
  engine = new RollupEngine(s.db, clock);
});
afterEach(async () => {
  await s.db.close();
});

const at = (iso: string) => new Date(iso);
const track = (name: string, iso: string, tenantId = T1) => s.analytics.track(name, {}, { userId: 'u1', tenantId }, at(iso));

async function buckets(): Promise<Array<{ metric: string; hour: string; d1: string; value: number }>> {
  const r = (await s.db.execute(sql`select metric, to_char(hour at time zone 'UTC', 'YYYY-MM-DD"T"HH24') as hour, d1, value::int as value from analytics_stat_buckets order by hour, d1`)) as unknown as {
    rows: Array<{ metric: string; hour: string; d1: string; value: number }>;
  };
  return r.rows;
}

describe('RollupEngine', () => {
  it('counts the trailing hours, then backfills the history and marks the source complete', async () => {
    engine.register(eventsSource('events', { names: ['page.view'] }));
    await track('page.view', '2026-11-11T09:10:00Z');
    await track('page.view', '2026-11-11T09:50:00Z');
    await track('order.paid', '2026-11-11T09:20:00Z');
    await track('page.view', '2026-11-01T12:00:00Z');
    const first = await engine.run('events');
    expect(first).toMatchObject({ complete: false, coveredFrom: at('2026-11-02T10:00:00Z') });
    expect(await buckets()).toEqual([{ metric: 'events.events', hour: '2026-11-11T09', d1: 'page.view', value: 2 }]);
    const second = await engine.run('events');
    expect(second).toMatchObject({ complete: true, coveredFrom: at('2026-11-01T12:00:00Z') });
    expect((await buckets()).map((b) => b.hour)).toEqual(['2026-11-01T12', '2026-11-11T09']);
  });

  it('counts a marked old hour again on the next run and forgets the mark after its until', async () => {
    engine.register(eventsSource('events', { names: ['page.view'] }));
    await track('page.view', '2026-11-05T08:00:00Z');
    await engine.run('events');
    await engine.run('events');
    await track('page.view', '2026-11-05T08:30:00Z');
    expect(await engine.markDirty('events', [at('2026-11-05T08:30:00Z'), at('2026-11-11T09:00:00Z'), null])).toBe(1);
    await engine.run('events');
    expect(await buckets()).toEqual([{ metric: 'events.events', hour: '2026-11-05T08', d1: 'page.view', value: 2 }]);
    const marks = (await s.db.execute(sql`select count(*)::int as n from analytics_dirty_hours`)) as unknown as { rows: Array<{ n: number }> };
    expect(marks.rows[0]?.n).toBe(0);
  });

  it('reads the buckets where they cover the range and counts the rest live', async () => {
    engine.register(eventsSource('events'));
    await track('page.view', '2026-11-11T08:10:00Z');
    await track('sign.up', '2026-11-11T08:40:00Z');
    await track('page.view', '2026-11-11T08:45:00Z', T2);
    await engine.run('events');
    await track('page.view', '2026-11-11T10:40:00Z');
    clock.set('2026-11-11T11:00:00Z');
    const q = { source: 'events', measure: 'events', tenantId: T1, from: at('2026-11-11T00:00:00Z'), to: at('2026-11-11T12:00:00Z') };
    expect(await engine.read({ ...q, grain: 'hour' })).toEqual([
      { at: at('2026-11-11T08:00:00Z'), dims: {}, value: 2 },
      { at: at('2026-11-11T10:00:00Z'), dims: {}, value: 1 },
    ]);
    expect(await engine.read({ ...q, groupBy: ['name'] })).toEqual([
      { at: at('2026-11-11T00:00:00Z'), dims: { name: 'page.view' }, value: 2 },
      { at: at('2026-11-11T00:00:00Z'), dims: { name: 'sign.up' }, value: 1 },
    ]);
    expect(await engine.read({ ...q, where: { name: 'sign.up' } })).toEqual([{ at: at('2026-11-11T00:00:00Z'), dims: {}, value: 1 }]);
  });

  it('counts the whole history again after a version change', async () => {
    engine.register(eventsSource('events', { names: ['page.view'] }));
    await track('page.view', '2026-11-11T09:10:00Z');
    await engine.run('events');
    const next = new RollupEngine(s.db, clock);
    next.register({
      key: 'events',
      version: 2,
      measures: ['views'],
      rows: (db, w) =>
        db
          .select(statRow({ tenantId: analyticsEvents.tenantId, at: analyticsEvents.at, measure: 'views', value: 10 }))
          .from(analyticsEvents)
          .where(sql`${analyticsEvents.at} >= ${w.from} and ${analyticsEvents.at} < ${w.to}`),
      first: async () => null,
    });
    await next.run('events');
    expect(await buckets()).toEqual([{ metric: 'events.views', hour: '2026-11-11T09', d1: '', value: 10 }]);
  });

  it('refuses a bad source key, a second source of one key and more than four dims', () => {
    const source = eventsSource('events');
    engine.register(source);
    expect(() => engine.register(source)).toThrow(expect.objectContaining({ code: 'analytics.stats.source' }));
    expect(() => engine.register({ ...source, key: 'Bad Key' })).toThrow(expect.objectContaining({ code: 'analytics.stats.source' }));
    expect(() => engine.register({ ...source, key: 'wide', dims: ['a', 'b', 'c', 'd', 'e'] })).toThrow(expect.objectContaining({ code: 'analytics.stats.source' }));
    expect(() => engine.source('none')).toThrow(expect.objectContaining({ code: 'analytics.stats.unknown' }));
  });
});

describe('runsOf', () => {
  it('merges adjacent hours into one window and drops a repeated hour', () => {
    const h = (n: number) => n * HOUR_MS;
    expect(runsOf([h(3), h(1), h(2), h(2), h(7)])).toEqual([
      { from: new Date(h(1)), to: new Date(h(4)) },
      { from: new Date(h(7)), to: new Date(h(8)) },
    ]);
  });
});

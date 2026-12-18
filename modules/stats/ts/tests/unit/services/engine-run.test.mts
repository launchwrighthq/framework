import { col, type Db, STATEMENT_BREAKPOINT, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { and, gte, lt, sql } from 'drizzle-orm';
import { integer, text, timestamp } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StatsDriver } from '../../../src/drivers/stats/contract.mts';
import { FakeStatsDriver } from '../../../src/drivers/stats/fake.mts';
import { PostgresStatsDriver } from '../../../src/drivers/stats/postgres.mts';
import { statsTables } from '../../../src/schema/index.mts';
import { defineSource, statRow } from '../../../src/services/custom.mts';
import { count, rollupOf, sum } from '../../../src/services/declare.mts';
import { StatsEngine } from '../../../src/services/engine.mts';
import { HOUR_MS } from '../../../src/services/types.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const NOW = '2026-11-11T10:30:00Z';

const runOrders = table('app', 'run_orders', {
  id: col.id(),
  tenantId: col.tenantId(),
  plan: text(),
  country: text(),
  amountCents: integer(),
  userId: text(),
  paidAt: timestamp({ withTimezone: true, mode: 'date' }),
});

const declared = (key: string, trailingHours = 2) =>
  rollupOf(runOrders, {
    key,
    at: runOrders.paidAt,
    dims: { plan: runOrders.plan, country: runOrders.country },
    measures: { paid: count(), revenue: sum(runOrders.amountCents) },
    people: { payers: { who: runOrders.userId, dims: ['country'] } },
    trailingHours,
  });

/** What one row adds to the custom source `paid`. A fingerprint of the source reads it. */
let rate = 1;

const custom = (version: number, extra: { retainedDays?: number; fingerprint?: () => Promise<string> } = {}) =>
  defineSource({
    key: 'paid',
    version,
    dims: ['plan'],
    measures: ['paid'],
    trailingHours: 2,
    rows: (db, w) =>
      db
        .select(statRow({ tenantId: runOrders.tenantId, at: runOrders.paidAt, measure: 'paid', dims: [runOrders.plan], value: rate }))
        .from(runOrders)
        .where(and(gte(runOrders.paidAt, w.from), lt(runOrders.paidAt, w.to))),
    first: async (db) => {
      const [row] = (await db.execute(sql`select min(paid_at) as first from ${runOrders}`)).rows as Array<{ first: string | Date | null }>;
      return row?.first == null ? null : new Date(row.first);
    },
    ...extra,
  });

let db: Db;
let clock: FakeClock;

async function install(key: string, trailingHours = 2): Promise<void> {
  for (const statement of declared(key, trailingHours).triggerSql(db).install.split(STATEMENT_BREAKPOINT)) await db.execute(sql.raw(statement));
}

function engineOf(maxDimValues = 1000): StatsEngine {
  const drivers: Record<string, StatsDriver> = { postgres: new PostgresStatsDriver(), fake: new FakeStatsDriver({}, { clock }) };
  const driver = (name: string): StatsDriver => {
    const found = drivers[name];
    if (found === undefined) throw new LaunchwrightError('test.driver.unknown', `No driver "${name}".`);
    return found;
  };
  return new StatsEngine({ db, clock, driver, defaultDriver: 'postgres', maxDimValues });
}

const at = (iso: string): Date => new Date(`${iso}Z`);

async function insert(...rows: Array<{ at: string; plan?: string; country?: string }>): Promise<void> {
  await db
    .insert(runOrders)
    .values(rows.map((r, i) => ({ tenantId: T1, plan: r.plan ?? 'pro', country: r.country ?? 'DE', amountCents: 100 + i, userId: `u${i}`, paidAt: at(r.at) })));
}

/** The stored sum of `metric` per UTC hour, from the buckets of the `postgres` driver. */
async function buckets(metric: string): Promise<Record<string, number>> {
  const result = await db.execute(
    sql`select to_char(hour at time zone 'UTC', 'YYYY-MM-DD"T"HH24') as hour, sum(value)::int as value from stats_buckets where metric = ${metric} group by 1 order by 1`,
  );
  return Object.fromEntries((result.rows as Array<{ hour: string; value: number }>).map((r) => [r.hour, r.value]));
}

async function markCount(source: string): Promise<number> {
  const result = await db.execute(sql`select count(*)::int as n from stats_marks where source = ${source}`);
  return (result.rows[0] as { n: number }).n;
}

beforeAll(async () => {
  db = await createTestDb([...statsTables, runOrders]);
  await install('orders');
  await install('drift', 2);
});
beforeEach(async () => {
  await db.execute(sql`truncate run_orders, stats_buckets, stats_days, stats_marks, stats_state, stats_person_days`);
  clock = fakeClock(NOW);
  rate = 1;
});
afterAll(async () => {
  await db.close();
});

describe('StatsEngine.run', () => {
  it('counts the trailing hours and one backfill step, then backfills to complete', async () => {
    const engine = engineOf();
    engine.register(declared('orders'));
    await insert({ at: '2026-11-11T09:15:00' }, { at: '2026-11-08T12:00:00' }, { at: '2026-11-01T10:40:00' });
    // The trailing window starts at 08:00, two hours before the current hour; one step is 7 days.
    expect(await engine.run('orders')).toMatchObject({ complete: false, coveredFrom: at('2026-11-04T08:00:00') });
    expect(await buckets('orders.paid')).toEqual({ '2026-11-08T12': 1, '2026-11-11T09': 1 });
    expect(await engine.run('orders')).toMatchObject({ complete: true, coveredFrom: at('2026-11-01T10:00:00') });
    expect(await buckets('orders.paid')).toEqual({ '2026-11-01T10': 1, '2026-11-08T12': 1, '2026-11-11T09': 1 });
  });

  it('counts the history again after a version change', async () => {
    await insert({ at: '2026-11-11T09:15:00' }, { at: '2026-11-08T12:00:00' });
    const before = engineOf();
    before.register(custom(1));
    await before.run('paid');
    rate = 5;
    const after = engineOf();
    after.register(custom(2));
    expect(await after.run('paid')).toMatchObject({ complete: true, coveredFrom: at('2026-11-08T12:00:00') });
    expect(await buckets('paid.paid')).toEqual({ '2026-11-08T12': 5, '2026-11-11T09': 5 });
  });

  it('counts the history again after a fingerprint change', async () => {
    await insert({ at: '2026-11-11T09:15:00' }, { at: '2026-11-08T12:00:00' });
    const engine = engineOf();
    engine.register(custom(1, { fingerprint: async () => `rate-${rate}` }));
    await engine.run('paid');
    await engine.run('paid');
    rate = 3;
    await engine.run('paid');
    expect(await buckets('paid.paid')).toEqual({ '2026-11-08T12': 3, '2026-11-11T09': 3 });
  });

  it('counts a marked hour once and then deletes the mark', async () => {
    await insert({ at: '2026-11-05T03:10:00' });
    const engine = engineOf();
    engine.register(custom(1));
    await engine.run('paid');
    await insert({ at: '2026-11-05T03:40:00' });
    await engine.run('paid');
    expect(await buckets('paid.paid')).toEqual({ '2026-11-05T03': 1 });
    // 10:00 lies inside the trailing window of a 10:30 clock, so it gets no mark.
    expect(await engine.markDirty('paid', [at('2026-11-05T03:40:00'), at('2026-11-11T10:00:00'), null])).toBe(1);
    await engine.run('paid');
    expect([await buckets('paid.paid'), await markCount('paid')]).toEqual([{ '2026-11-05T03': 2 }, 0]);
  });

  it('counts a mark with a future until on each run until it passes', async () => {
    await insert({ at: '2026-11-05T03:10:00' });
    const engine = engineOf();
    engine.register(custom(1));
    await engine.run('paid');
    await engine.markDirty('paid', [at('2026-11-05T03:10:00')], { untilMs: 2 * HOUR_MS });
    await engine.run('paid');
    await insert({ at: '2026-11-05T03:40:00' });
    await clock.advance(HOUR_MS);
    await engine.run('paid');
    expect([await buckets('paid.paid'), await markCount('paid')]).toEqual([{ '2026-11-05T03': 2 }, 1]);
    await insert({ at: '2026-11-05T03:50:00' });
    await clock.advance(HOUR_MS);
    await engine.run('paid');
    await insert({ at: '2026-11-05T03:55:00' });
    await engine.run('paid');
    expect([await buckets('paid.paid'), await markCount('paid')]).toEqual([{ '2026-11-05T03': 3 }, 0]);
  });

  it('refuses a declared rollup whose trigger is missing', async () => {
    const engine = engineOf();
    engine.register(declared('bare'));
    await expect(engine.run('bare')).rejects.toMatchObject({ code: 'stats.trigger.missing', message: expect.stringContaining('lw stats triggers') });
  });

  it('refuses a declared rollup whose trigger is stale', async () => {
    const engine = engineOf();
    // The installed trigger of `drift` marks with 2 trailing hours; this declaration has 3.
    engine.register(declared('drift', 3));
    await expect(engine.run('drift')).rejects.toMatchObject({ code: 'stats.trigger.stale', message: expect.stringContaining('lw stats triggers') });
  });

  it('keeps the buckets before the retention cut through a version reset', async () => {
    await insert({ at: '2026-11-02T12:00:00' }, { at: '2026-11-07T12:00:00' }, { at: '2026-11-09T12:00:00' }, { at: '2026-11-10T12:00:00' });
    const before = engineOf();
    before.register(custom(1, { retainedDays: 5 }));
    // The cut is the fifth UTC midnight before the clock, so the oldest row stays uncounted.
    expect(await before.run('paid')).toMatchObject({ complete: true, coveredFrom: at('2026-11-06T00:00:00') });
    clock.set('2026-11-14T10:30:00Z');
    await db.execute(sql`delete from run_orders where paid_at < ${at('2026-11-09T00:00:00')}`);
    const after = engineOf();
    after.register(custom(2, { retainedDays: 5 }));
    expect(await after.run('paid')).toMatchObject({ complete: true, coveredFrom: at('2026-11-06T00:00:00') });
    expect(await buckets('paid.paid')).toEqual({ '2026-11-07T12': 1, '2026-11-09T12': 1, '2026-11-10T12': 1 });
    const answer = await after.read('paid', { tenantId: T1, measures: ['paid'], from: at('2026-11-01T00:00:00'), to: at('2026-11-15T00:00:00') });
    expect(answer.current).toEqual([{ paid: 3 }]);
  });

  it('reports a dim past maxDimValues and still completes the run', async () => {
    const engine = engineOf(3);
    engine.register(declared('orders'));
    await insert(...['p1', 'p2', 'p3', 'p4', 'p5'].map((plan, i) => ({ at: `2026-11-11T09:0${i}:00`, plan })));
    expect(await engine.run('orders')).toMatchObject({ source: 'orders', complete: true });
    const [status] = await engine.status();
    expect(status).toMatchObject({ key: 'orders', lastRunAt: new Date(NOW), warnings: [{ dim: 'plan', hour: '2026-11-11T09:00:00.000Z', values: 5 }] });
  });
});

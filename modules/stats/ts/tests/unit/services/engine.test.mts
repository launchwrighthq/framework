import { asTenant, col, type Db, STATEMENT_BREAKPOINT, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock, seededRandom } from '@launchwrighthq/testing';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { integer, text, timestamp } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatsDriver } from '../../../src/drivers/stats/contract.mts';
import { FakeStatsDriver } from '../../../src/drivers/stats/fake.mts';
import { PostgresStatsDriver } from '../../../src/drivers/stats/postgres.mts';
import { statsState, statsTables } from '../../../src/schema/index.mts';
import { defineSource, statRow } from '../../../src/services/custom.mts';
import { count, rollupOf, sum } from '../../../src/services/declare.mts';
import { StatsEngine } from '../../../src/services/engine.mts';
import { DAY_MS, floorDay, HOUR_MS, type StatSource } from '../../../src/services/types.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const T2 = '0190f0f0-0000-7000-8000-000000000002';
const NOW = '2026-11-11T10:30:00Z';
const PLANS = ['pro', 'basic', 'team'];
const COUNTRIES = ['DE', 'FR'];

const engOrders = table('app', 'eng_orders', {
  id: col.id(),
  tenantId: col.tenantId(),
  plan: text(),
  country: text(),
  note: text(),
  amountCents: integer(),
  userId: text(),
  paidAt: timestamp({ withTimezone: true, mode: 'date' }),
});

/** The client adds the tenant to each query of this table. */
const ownOrders = table('app', 'own_orders', { id: col.id(), plan: text(), userId: text(), paidAt: timestamp({ withTimezone: true, mode: 'date' }) }, { tenant: true });

const declared = (key: string, driver?: string) =>
  rollupOf(engOrders, {
    key,
    at: engOrders.paidAt,
    dims: { plan: engOrders.plan, country: engOrders.country },
    measures: { paid: count(), revenue: sum(engOrders.amountCents) },
    people: { payers: { who: engOrders.userId, dims: ['country'] } },
    ...(driver === undefined ? {} : { driver }),
  });

const custom = () =>
  defineSource({
    key: 'paid',
    version: 1,
    dims: ['plan'],
    measures: ['paid'],
    trailingHours: 2,
    rows: (db, w) =>
      db
        .select(statRow({ tenantId: engOrders.tenantId, at: engOrders.paidAt, measure: 'paid', dims: [engOrders.plan] }))
        .from(engOrders)
        .where(and(gte(engOrders.paidAt, w.from), lt(engOrders.paidAt, w.to))),
    first: async (db) => {
      const [row] = (await db.execute(sql`select min(paid_at) as first from ${engOrders}`)).rows as Array<{ first: string | Date | null }>;
      return row?.first == null ? null : new Date(row.first);
    },
  });

let db: Db;
let clock: FakeClock;
let postgres: PostgresStatsDriver;

function engineOf(defaultDriver = 'postgres'): StatsEngine {
  postgres = new PostgresStatsDriver();
  const drivers: Record<string, StatsDriver> = { postgres, fake: new FakeStatsDriver({}, { clock }) };
  const driver = (name: string): StatsDriver => {
    const found = drivers[name];
    if (found === undefined) throw new LaunchwrightError('test.driver.unknown', `No driver "${name}".`);
    return found;
  };
  return new StatsEngine({ db, clock, driver, defaultDriver, maxDimValues: 1000 });
}

/** A clock on the database time, so the triggers and the engine agree on which hour is old. */
async function useDbTime(): Promise<Date> {
  const [row] = (await db.execute(sql`select now() as now`)).rows as Array<{ now: string | Date }>;
  clock = fakeClock(new Date(row?.now ?? '').toISOString());
  return clock.date();
}

const at = (iso: string): Date => new Date(`${iso}Z`);
const ago = (ms: number): Date => new Date(clock.now() - ms);

interface Row {
  tenantId?: string;
  paidAt: Date;
  plan?: string;
  country?: string;
  amountCents?: number;
  userId?: string;
}

async function insert(...rows: Row[]): Promise<string[]> {
  const values = rows.map((r) => ({ tenantId: T1, plan: 'pro', country: 'DE', note: 'n', amountCents: 100, userId: 'u1', ...r }));
  return (await db.insert(engOrders).values(values).returning({ id: engOrders.id })).map((r) => r.id);
}

async function markCount(): Promise<number> {
  return ((await db.execute(sql`select count(*)::int as n from stats_marks`)).rows[0] as { n: number }).n;
}

beforeAll(async () => {
  db = await createTestDb([...statsTables, engOrders, ownOrders]);
  for (const key of ['orders', 'orders-fake']) {
    for (const statement of declared(key).triggerSql(db).install.split(STATEMENT_BREAKPOINT)) await db.execute(sql.raw(statement));
  }
});
beforeEach(async () => {
  await db.execute(sql`truncate eng_orders, own_orders, stats_buckets, stats_days, stats_marks, stats_state, stats_person_days`);
  clock = fakeClock(NOW);
});
afterAll(async () => {
  await db.close();
});

/** The span of every row of the tests on the database time: 31 days back, two ahead. */
const span = () => ({ from: new Date(floorDay(clock.date()).getTime() - 31 * DAY_MS), to: new Date(floorDay(clock.date()).getTime() + 2 * DAY_MS) });

type Totals = Record<string, string>;

/** The GROUP BY answers of the table for the reads of `answers`. */
async function expected(): Promise<Totals> {
  const { from, to } = span();
  const scope = sql`tenant_id = ${T1} and paid_at >= ${from} and paid_at < ${to}`;
  const rows = async (q: ReturnType<typeof sql>) => JSON.stringify((await db.execute(q)).rows.map((r) => ('at' in r ? { ...r, at: new Date(r.at as string | Date) } : r)));
  return {
    byPlan: await rows(sql`select plan, count(*)::int as paid, sum(amount_cents)::int as revenue from ${engOrders} where ${scope} group by plan order by plan`),
    byDay: await rows(
      sql`select (date_trunc('day', paid_at at time zone 'UTC') at time zone 'UTC') as at, count(*)::int as paid from ${engOrders} where ${scope} and country = 'DE' group by 1 order by 1`,
    ),
    payers: await rows(sql`select country, count(distinct user_id)::int as payers from ${engOrders} where ${scope} group by country order by country`),
  };
}

/** The engine's answers to the reads of `expected`, in its row shapes. */
async function answers(engine: StatsEngine, source: StatSource): Promise<Totals> {
  const { from, to } = span();
  const byPlan = await engine.read(source, { tenantId: T1, measures: ['paid', 'revenue'], from, to, groupBy: ['plan'] });
  const byDay = await engine.read(source, { tenantId: T1, measures: ['paid'], from, to, grain: 'day', where: { country: 'DE' } });
  const payers = await engine.people(source, { tenantId: T1, facts: ['payers'], from, to, groupBy: ['country'] });
  return {
    byPlan: JSON.stringify(byPlan.current),
    byDay: JSON.stringify(byDay.current.filter((r) => (r.paid ?? 0) > 0).map((r) => ({ at: r.at, paid: r.paid }))),
    payers: JSON.stringify(payers.current),
  };
}

describe('StatsEngine', () => {
  it('refuses a second source with a registered key', () => {
    const engine = engineOf();
    engine.register(custom());
    expect(() => engine.register(custom())).toThrow(expect.objectContaining({ code: 'stats.source.duplicate' }));
  });

  it('refuses a declared rollup on an unknown driver with the lookup error', () => {
    expect(() => engineOf().register(declared('orders', 'nope'))).toThrow(expect.objectContaining({ code: 'test.driver.unknown' }));
  });

  it('refuses a read of a source that no one registered', async () => {
    const engine = engineOf();
    expect(() => engine.source('ghost')).toThrow(expect.objectContaining({ code: 'stats.source.unknown' }));
    await expect(engine.read('ghost', { tenantId: T1, measures: ['paid'], from: at('2026-11-01T00:00:00'), to: at('2026-11-02T00:00:00') })).rejects.toMatchObject({
      code: 'stats.source.unknown',
    });
  });

  it('runs a custom source on postgres when the default driver is fake', async () => {
    const engine = engineOf('fake');
    const source = engine.register(custom());
    await insert({ paidAt: at('2026-11-11T09:15:00') });
    await engine.run('paid');
    expect(engine.driverOf(source)).toBe(postgres);
    expect((await engine.status())[0]).toMatchObject({ key: 'paid', driver: 'postgres', held: 1 });
  });

  it('gives asOf at the last run once stored rows serve a read', async () => {
    const engine = engineOf();
    const source = engine.register(custom());
    await insert({ paidAt: at('2026-11-11T09:15:00') });
    const q = { tenantId: T1, measures: ['paid'] as const, from: at('2026-11-11T00:00:00'), to: at('2026-11-12T00:00:00') };
    // Before a run the read is live, so the driver's statement time stands; the fake clock is far before it.
    expect((await engine.read(source, q)).asOf.getTime()).toBeGreaterThan(clock.now());
    await engine.run('paid');
    expect((await engine.read(source, q)).asOf).toEqual(new Date(NOW));
  });

  it('gives the run, coverage, trigger and held rows of each source', async () => {
    const engine = engineOf();
    engine.register(declared('orders'));
    engine.register(custom());
    await insert({ paidAt: at('2026-11-11T09:15:00'), userId: 'u1' }, { paidAt: at('2026-11-10T12:00:00'), userId: 'u2' });
    await engine.runAll();
    const run = { lastRunAt: new Date(NOW), ms: 0, complete: true, coveredFrom: at('2026-11-10T12:00:00'), warnings: [] };
    // `orders` writes 2 measures in 2 hours and 2 person rows; `paid` writes 1 measure in 2 hours.
    expect(await engine.status()).toEqual([
      { key: 'orders', kind: 'declared', driver: 'postgres', trigger: 'ok', rows: 6, held: 4, ...run },
      { key: 'paid', kind: 'custom', driver: 'postgres', trigger: 'none', rows: 2, held: 2, ...run },
    ]);
  });

  it('runs the other sources past a failed one, then throws', async () => {
    const engine = engineOf();
    engine.register(declared('bare'));
    engine.register(custom());
    await expect(engine.runAll()).rejects.toMatchObject({ code: 'stats.run.failed', context: { sources: ['bare'] } });
    expect((await engine.status()).map((s) => [s.key, s.lastRunAt])).toEqual([
      ['bare', null],
      ['paid', new Date(NOW)],
    ]);
  });

  it('plans a read again when a run lands during it', async () => {
    const engine = engineOf();
    const source = engine.register(custom());
    await insert({ paidAt: at('2026-11-11T09:15:00') });
    await engine.run('paid');
    const [row] = await db.select().from(statsState).where(eq(statsState.source, 'paid'));
    const later = { ...row, lastRunAt: new Date(row?.lastRunAt.getTime() ?? 0) };
    const spy = vi.spyOn(engine as unknown as { stateOf(s: StatSource): Promise<unknown> }, 'stateOf').mockResolvedValueOnce({ ...row, lastRunAt: new Date(0) }).mockResolvedValue(later);
    const answer = await engine.read(source, { tenantId: T1, measures: ['paid'], from: at('2026-11-11T00:00:00'), to: at('2026-11-12T00:00:00') });
    expect([answer.current, spy.mock.calls.length]).toEqual([[{ paid: 1 }], 4]);
  });

  it('fails a read with stats.read.moving when every plan meets a new run', async () => {
    const engine = engineOf();
    const source = engine.register(custom());
    await engine.run('paid');
    const [row] = await db.select().from(statsState).where(eq(statsState.source, 'paid'));
    let n = 0;
    vi.spyOn(engine as unknown as { stateOf(s: StatSource): Promise<unknown> }, 'stateOf').mockImplementation(async () => ({ ...row, lastRunAt: new Date(n++) }));
    await expect(engine.read(source, { tenantId: T1, measures: ['paid'], from: at('2026-11-11T00:00:00'), to: at('2026-11-12T00:00:00') })).rejects.toMatchObject({
      code: 'stats.read.moving',
    });
  });

  it('gives the same answers for a declared rollup on the fake and postgres drivers', async () => {
    await useDbTime();
    const engine = engineOf();
    const onPostgres = engine.register(declared('orders'));
    const onFake = engine.register(declared('orders-fake', 'fake'));
    await insert(
      { paidAt: ago(HOUR_MS / 2), plan: 'pro', userId: 'u1' },
      { paidAt: ago(3 * DAY_MS), plan: 'basic', country: 'FR', userId: 'u2' },
      { paidAt: ago(9 * DAY_MS), plan: 'team', amountCents: 7, userId: 'u1' },
    );
    for (let i = 0; i < 2; i++) {
      await engine.runAll();
      expect(await answers(engine, onFake)).toEqual(await answers(engine, onPostgres));
    }
  });
});

describe('StatsEngine with the generated trigger', () => {
  /** Runs until the backfill covers 30 days, so an old row lies in the stored span. */
  async function settled(): Promise<{ engine: StatsEngine; source: StatSource }> {
    const engine = engineOf();
    const source = engine.register(declared('orders'));
    for (let i = 0; i < 6; i++) {
      await clock.advance(60_000);
      await engine.run('orders');
    }
    return { engine, source };
  }

  async function runOnce(engine: StatsEngine): Promise<void> {
    await clock.advance(60_000);
    await engine.run('orders');
  }

  beforeEach(async () => {
    await useDbTime();
  });

  it('moves the count of an old row whose plan changes after one run', async () => {
    const [id] = await insert({ paidAt: ago(10 * DAY_MS), plan: 'pro' }, { paidAt: ago(20 * DAY_MS), plan: 'pro' });
    const { engine, source } = await settled();
    await db.update(engOrders).set({ plan: 'basic' }).where(eq(engOrders.id, id as string));
    await runOnce(engine);
    expect(await answers(engine, source)).toEqual(await expected());
  });

  it('moves the count of an old row whose timestamp moves after one run', async () => {
    const [id] = await insert({ paidAt: ago(10 * DAY_MS) }, { paidAt: ago(20 * DAY_MS) });
    const { engine, source } = await settled();
    await db.update(engOrders).set({ paidAt: ago(4 * DAY_MS + 5 * HOUR_MS) }).where(eq(engOrders.id, id as string));
    await runOnce(engine);
    expect(await answers(engine, source)).toEqual(await expected());
  });

  it('drops the count of a hard-deleted old row after one run', async () => {
    const [id] = await insert({ paidAt: ago(10 * DAY_MS) }, { paidAt: ago(20 * DAY_MS) });
    const { engine, source } = await settled();
    await db.delete(engOrders).where(eq(engOrders.id, id as string));
    await runOnce(engine);
    expect(await answers(engine, source)).toEqual(await expected());
  });

  it('adds no mark for an unrelated update or a current insert', async () => {
    await insert({ paidAt: ago(10 * DAY_MS) });
    await settled();
    // The trigger of `orders-fake` keeps the mark of the first insert: no run of that source reads it.
    const before = await markCount();
    await db.update(engOrders).set({ note: 'changed' });
    await insert({ paidAt: clock.date() });
    expect(await markCount()).toBe(before);
  });

  // Between two runs, a late write to a stored hour shows only after the next run.
  it('answers every read like a GROUP BY over the table before the first run and after each run', async () => {
    const random = seededRandom();
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
    const engine = engineOf();
    const sources = [engine.register(declared('orders')), engine.register(declared('orders-fake', 'fake'))];
    const randomRow = (): Row => ({
      tenantId: random() < 0.8 ? T1 : T2,
      paidAt: ago(random() < 0.2 ? random() * 2 * HOUR_MS : random() * 30 * DAY_MS),
      plan: pick(PLANS),
      country: pick(COUNTRIES),
      amountCents: 1 + Math.floor(random() * 1000),
      userId: `u${Math.floor(random() * 10)}`,
    });
    await insert(...Array.from({ length: 60 }, randomRow));
    const live = await expected();
    for (const source of sources) expect(await answers(engine, source)).toEqual(live);
    for (let round = 0; round < 5; round++) {
      const ids = (await db.select({ id: engOrders.id }).from(engOrders)).map((r) => r.id);
      for (let i = 0; i < 5; i++) {
        const change = randomRow();
        const field = pick(['paidAt', 'plan', 'country', 'amountCents', 'userId'] as const);
        await db.update(engOrders).set({ [field]: change[field] }).where(eq(engOrders.id, pick(ids)));
      }
      for (let i = 0; i < 3; i++) await db.delete(engOrders).where(eq(engOrders.id, pick(ids)));
      await insert(...Array.from({ length: 15 }, randomRow));
      const want = await expected();
      await clock.advance(10 * 60_000);
      await engine.runAll();
      for (const source of sources) expect(await answers(engine, source)).toEqual(want);
    }
  });
});

describe.each(['postgres', 'fake'])('a rollup over a tenant table on the %s driver', (driver) => {
  it('counts the rows of every tenant, and answers for the tenant of the read', async () => {
    const stats = rollupOf(ownOrders, {
      key: `own-${driver}`,
      at: ownOrders.paidAt,
      dims: { plan: ownOrders.plan },
      measures: { paid: count() },
      people: { payers: { who: ownOrders.userId, dims: ['plan'] } },
      driver,
    });
    const engine = engineOf();
    engine.register(stats);
    for (const statement of stats.triggerSql(db).install.split(STATEMENT_BREAKPOINT)) await db.execute(sql.raw(statement));
    const paid = { plan: 'pro', paidAt: at('2026-11-11T09:10:00') };
    const live = { plan: 'pro', paidAt: at('2026-11-11T10:40:00') };
    await asTenant(T1, () => db.insert(ownOrders).values(['u1', 'u2', 'u5'].map((userId) => ({ ...paid, userId }))));
    await asTenant(T2, () => db.insert(ownOrders).values({ ...paid, userId: 'u3' }));
    await engine.run(stats.key);
    // After the last run, so the read counts this row live.
    clock.advance(20 * 60_000);
    await asTenant(T2, () => db.insert(ownOrders).values({ ...live, userId: 'u4' }));
    const q = { from: at('2026-11-11T09:00:00'), to: at('2026-11-11T11:00:00') };
    const ask = async (tenantId: string) => [
      (await engine.read(stats, { ...q, tenantId, measures: ['paid'] })).current,
      (await engine.people(stats, { from: at('2026-11-11T00:00:00'), to: at('2026-11-12T00:00:00'), tenantId, facts: ['payers'] })).current,
    ];
    // The tenant of the caller does not change the answer for the tenant that the read names.
    const answers = await asTenant(T1, async () => [await ask(T1), await ask(T2)]);
    await engine.run(stats.key);
    expect([...answers, await ask(T2)]).toEqual([
      [[{ paid: 3 }], [{ payers: 3 }]],
      [[{ paid: 2 }], [{ payers: 2 }]],
      [[{ paid: 2 }], [{ payers: 2 }]],
    ]);
  });
});

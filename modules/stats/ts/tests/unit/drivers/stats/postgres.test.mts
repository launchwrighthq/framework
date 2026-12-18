import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { type SQL, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReadContext } from '../../../../src/drivers/stats/contract.mts';
import { PostgresStatsDriver } from '../../../../src/drivers/stats/postgres.mts';
import { statsTables } from '../../../../src/schema/index.mts';
import { floorHour, type StatSource, type StatWindow } from '../../../../src/services/types.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const T2 = '0190f0f0-0000-7000-8000-000000000002';

interface Order {
  tenant: string;
  at: string;
  plan: string;
  country: string;
  amount: number;
  user: string;
}

const ORDERS: readonly Order[] = [
  { tenant: T1, at: '2026-11-10T09:10:00Z', plan: 'pro', country: 'DE', amount: 500, user: 'u1' },
  { tenant: T1, at: '2026-11-10T09:40:00Z', plan: 'pro', country: 'FR', amount: 300, user: 'u2' },
  { tenant: T1, at: '2026-11-10T13:00:00Z', plan: 'basic', country: 'DE', amount: 100, user: 'u1' },
  { tenant: T1, at: '2026-11-11T08:00:00Z', plan: 'pro', country: 'DE', amount: 700, user: 'u3' },
  { tenant: T1, at: '2026-11-11T10:00:00Z', plan: 'basic', country: 'DE', amount: 0, user: 'u2' },
  { tenant: T2, at: '2026-11-10T09:20:00Z', plan: 'pro', country: 'DE', amount: 999, user: 'u9' },
];

const at = (iso: string): Date => new Date(iso);
const SPAN: StatWindow = { from: at('2026-11-10T00:00:00Z'), to: at('2026-11-12T00:00:00Z') };

let db: Db;
let orders: Order[];
let truncate: boolean;
const driver = new PostgresStatsDriver();

const inside = (o: Order, w: StatWindow): boolean => at(o.at) >= w.from && at(o.at) < w.to;
const hourOf = (o: Order): string => (truncate ? floorHour(at(o.at)).toISOString() : o.at);

function valuesOf(columns: string, rows: SQL[], empty: SQL): SQL {
  if (rows.length === 0) return sql`select ${empty} where false`;
  return sql`select * from (values ${sql.join(rows, sql`, `)}) as v(${sql.raw(columns)})`;
}

/** Two projected rows per order: `paid` adds 1, `revenue` adds the amount. */
function projection(w: StatWindow): SQL {
  const rows = orders
    .filter((o) => inside(o, w))
    .flatMap((o) =>
      (
        [
          ['paid', 1],
          ['revenue', o.amount],
        ] as const
      ).map(([measure, value]) => sql`(${o.tenant}::uuid, ${hourOf(o)}::timestamptz, ${o.at}::text, ${measure}::text, ${o.plan}::text, ${o.country}::text, ''::text, ''::text, ${value}::bigint)`),
    );
  const empty = sql.raw(`null::uuid as tenant_id, null::timestamptz as hour, ''::text as key, ''::text as measure, ''::text as d1, ''::text as d2, ''::text as d3, ''::text as d4, 0::bigint as value`);
  return valuesOf('tenant_id, hour, key, measure, d1, d2, d3, d4, value', rows, empty);
}

/** Fact `payers`: the user of each order, with the country as its one dim. */
function people(w: StatWindow): SQL {
  const rows = orders.filter((o) => inside(o, w)).map((o) => sql`(${o.tenant}::uuid, 'payers'::text, ${o.user}::text, ${o.country}::text, ''::text, ${o.at}::timestamptz)`);
  const empty = sql.raw(`null::uuid as tenant_id, ''::text as fact, ''::text as subject, ''::text as d1, ''::text as d2, null::timestamptz as at`);
  return valuesOf('tenant_id, fact, subject, d1, d2, at', rows, empty);
}

function sourceOf(key: string): StatSource {
  return {
    key,
    kind: 'custom',
    version: '1',
    dims: ['plan', 'country'],
    measures: ['paid', 'revenue'],
    facts: ['payers'],
    factDims: { payers: ['country'] },
    trailingHours: 2,
    backfillDays: 7,
    retainedDays: null,
    driver: 'postgres',
    rows: (_db, w) => projection(w),
    peopleRows: (_db, w) => people(w),
    first: async () => null,
    triggerSql: () => null,
  };
}
const source = sourceOf('orders');

async function store(window: StatWindow = SPAN, s: StatSource = source): Promise<number> {
  const written = await driver.apply(db, s, [window], projection(window));
  await driver.applyPeople(db, s, [window], people(window));
  return written;
}

const ctx = (covered: StatWindow | null): ReadContext => ({ db, covered, live: (w) => projection(w), livePeople: (w) => people(w) });

async function select<T>(query: SQL): Promise<T[]> {
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows;
}

const utc = (column: string, format = 'YYYY-MM-DD"T"HH24'): SQL => sql.raw(`to_char(${column} at time zone 'UTC', '${format}')`);
const buckets = (metric: string) =>
  select<{ hour: string; d1: string; d2: string; value: number }>(
    sql`select ${utc('hour')} as hour, d1, d2, value::int as value from stats_buckets where tenant_id = ${T1}::uuid and metric = ${metric} order by 1, 2, 3`,
  );
const days = (metric: string) =>
  select<{ day: string; d1: string; d2: string; value: number }>(
    sql`select ${utc('day')} as day, d1, d2, value::int as value from stats_days where tenant_id = ${T1}::uuid and metric = ${metric} order by 1, 2, 3`,
  );
const persons = () =>
  select<{ subject: string; day: string; d1: string; at: string }>(
    sql`select subject, ${utc('day')} as day, d1, ${utc('at', 'YYYY-MM-DD"T"HH24:MI')} as at from stats_person_days where tenant_id = ${T1}::uuid order by 1, 2, 3`,
  );
const tuples = () =>
  select<{ t: string }>(
    sql`select 'b' || xmin::text || ctid::text as t from stats_buckets union all select 'd' || xmin::text || ctid::text from stats_days union all select 'p' || xmin::text || ctid::text from stats_person_days order by 1`,
  );

beforeEach(async () => {
  db = await createTestDb(statsTables);
  orders = [...ORDERS];
  truncate = true;
});
afterEach(async () => {
  await db.close();
});

describe('PostgresStatsDriver apply', () => {
  it('sums the projection per tenant, hour and dims and drops a zero sum', async () => {
    // 12 projected rows of two tenants give 11 buckets: the revenue of the order of amount 0 sums to zero.
    expect(await store()).toBe(11);
    expect(await buckets('orders.revenue')).toEqual([
      { hour: '2026-11-10T09', d1: 'pro', d2: 'DE', value: 500 },
      { hour: '2026-11-10T09', d1: 'pro', d2: 'FR', value: 300 },
      { hour: '2026-11-10T13', d1: 'basic', d2: 'DE', value: 100 },
      { hour: '2026-11-11T08', d1: 'pro', d2: 'DE', value: 700 },
    ]);
    expect(await days('orders.paid')).toEqual([
      { day: '2026-11-10T00', d1: 'basic', d2: 'DE', value: 1 },
      { day: '2026-11-10T00', d1: 'pro', d2: 'DE', value: 1 },
      { day: '2026-11-10T00', d1: 'pro', d2: 'FR', value: 1 },
      { day: '2026-11-11T00', d1: 'basic', d2: 'DE', value: 1 },
      { day: '2026-11-11T00', d1: 'pro', d2: 'DE', value: 1 },
    ]);
    expect(await driver.held(db, source)).toEqual({ rows: 11 });
  });

  it('changes no tuple when the same rows apply again', async () => {
    await store();
    const before = await tuples();
    expect(await driver.apply(db, source, [SPAN], projection(SPAN))).toBe(0);
    expect(await driver.applyPeople(db, source, [SPAN], people(SPAN))).toBe(0);
    expect(await tuples()).toEqual(before);
  });

  it('rewrites changed rows and deletes vanished rows only inside the hours', async () => {
    await store();
    const kept = await select<{ t: string }>(sql`select xmin::text as t from stats_buckets where metric = 'orders.paid' and d2 = 'FR'`);
    orders = orders.filter((o) => o.at !== '2026-11-10T13:00:00Z').map((o) => (o.user === 'u1' || o.user === 'u3' ? { ...o, amount: o.amount + 100 } : o));
    const window = { from: at('2026-11-10T09:00:00Z'), to: at('2026-11-10T14:00:00Z') };
    // One revenue row changes and the paid and revenue rows of 13:00 vanish. The 11-11 order of u3 is outside the hours.
    expect(await driver.apply(db, source, [window], projection(SPAN))).toBe(3);
    expect(await buckets('orders.revenue')).toEqual([
      { hour: '2026-11-10T09', d1: 'pro', d2: 'DE', value: 600 },
      { hour: '2026-11-10T09', d1: 'pro', d2: 'FR', value: 300 },
      { hour: '2026-11-11T08', d1: 'pro', d2: 'DE', value: 700 },
    ]);
    expect(await days('orders.revenue')).toEqual([
      { day: '2026-11-10T00', d1: 'pro', d2: 'DE', value: 600 },
      { day: '2026-11-10T00', d1: 'pro', d2: 'FR', value: 300 },
      { day: '2026-11-11T00', d1: 'pro', d2: 'DE', value: 700 },
    ]);
    expect(await select(sql`select xmin::text as t from stats_buckets where metric = 'orders.paid' and d2 = 'FR'`)).toEqual(kept);
  });

  it('keeps the first moment of each person and day', async () => {
    await store();
    expect(await persons()).toEqual([
      { subject: 'u1', day: '2026-11-10T00', d1: 'DE', at: '2026-11-10T09:10' },
      { subject: 'u2', day: '2026-11-10T00', d1: 'FR', at: '2026-11-10T09:40' },
      { subject: 'u2', day: '2026-11-11T00', d1: 'DE', at: '2026-11-11T10:00' },
      { subject: 'u3', day: '2026-11-11T00', d1: 'DE', at: '2026-11-11T08:00' },
    ]);
  });

  it('buckets by the UTC hour and day in a session of another time zone', async () => {
    await db.execute(sql`set TimeZone = 'Asia/Kolkata'`);
    truncate = false;
    orders = [{ tenant: T1, at: '2026-11-10T20:45:00Z', plan: 'pro', country: 'DE', amount: 5, user: 'u1' }];
    await store();
    expect(await buckets('orders.paid')).toEqual([{ hour: '2026-11-10T20', d1: 'pro', d2: 'DE', value: 1 }]);
    expect(await days('orders.paid')).toEqual([{ day: '2026-11-10T00', d1: 'pro', d2: 'DE', value: 1 }]);
    expect((await persons()).map((p) => p.day)).toEqual(['2026-11-10T00']);
    const answer = await driver.read(ctx(null), source, { tenantId: T1, measures: ['paid'], from: at('2026-11-10T20:00:00Z'), to: at('2026-11-10T22:00:00Z'), grain: 'hour' });
    expect(answer.current).toEqual([
      { at: at('2026-11-10T20:00:00Z'), paid: 1 },
      { at: at('2026-11-10T21:00:00Z'), paid: 0 },
    ]);
  });
});

describe('PostgresStatsDriver read', () => {
  const read = (q: Partial<Parameters<PostgresStatsDriver['read']>[2]>, covered: StatWindow | null = SPAN) =>
    driver.read(ctx(covered), source, { tenantId: T1, measures: ['paid', 'revenue'], from: SPAN.from, to: SPAN.to, ...q });

  beforeEach(async () => {
    await store();
  });

  it('sums each measure of the window in one row', async () => {
    expect((await read({})).current).toEqual([{ paid: 5, revenue: 1600 }]);
  });

  it('groups by a dim and keeps the rows of a where', async () => {
    const answer = await read({ groupBy: ['plan'], where: { country: 'DE' } });
    expect(answer.current).toEqual([
      { plan: 'basic', paid: 2, revenue: 100 },
      { plan: 'pro', paid: 2, revenue: 1200 },
    ]);
  });

  it('answers an hourly and a daily series with a row per point', async () => {
    expect((await read({ from: at('2026-11-10T09:00:00Z'), to: at('2026-11-10T11:30:00Z'), grain: 'hour' })).current).toEqual([
      { at: at('2026-11-10T09:00:00Z'), paid: 2, revenue: 800 },
      { at: at('2026-11-10T10:00:00Z'), paid: 0, revenue: 0 },
      { at: at('2026-11-10T11:00:00Z'), paid: 0, revenue: 0 },
    ]);
    expect((await read({ grain: 'day' })).current).toEqual([
      { at: at('2026-11-10T00:00:00Z'), paid: 3, revenue: 900 },
      { at: at('2026-11-11T00:00:00Z'), paid: 2, revenue: 700 },
    ]);
  });

  it('answers the previous window of the same length', async () => {
    const answer = await read({ from: at('2026-11-11T00:00:00Z'), compare: 'previous' });
    expect(answer.current).toEqual([{ paid: 2, revenue: 700 }]);
    expect(answer.previous).toEqual([{ paid: 3, revenue: 900 }]);
  });

  it('answers zeros for a tenant with no row', async () => {
    const answer = await read({ tenantId: '0190f0f0-0000-7000-8000-000000000003', compare: 'previous' });
    expect(answer.current).toEqual([{ paid: 0, revenue: 0 }]);
    expect(answer.previous).toEqual([{ paid: 0, revenue: 0 }]);
  });

  it('adds the live rows of the hours outside the coverage', async () => {
    // 09:15 is stored in the bucket of 09:00; 09:45 comes after the coverage and is counted live.
    orders.push(
      { tenant: T1, at: '2026-11-11T09:15:00Z', plan: 'pro', country: 'FR', amount: 20, user: 'u4' },
      { tenant: T1, at: '2026-11-11T09:45:00Z', plan: 'pro', country: 'FR', amount: 50, user: 'u4' },
    );
    const covered = { from: at('2026-11-10T12:00:00Z'), to: at('2026-11-11T09:30:00Z') };
    await driver.reset(db, source);
    await driver.apply(db, source, [covered], projection(covered));
    expect((await read({}, covered)).current).toEqual([{ paid: 7, revenue: 1670 }]);
    const hour = { from: at('2026-11-11T09:00:00Z'), to: at('2026-11-11T10:00:00Z'), grain: 'hour' as const };
    expect((await read(hour, covered)).current).toEqual([{ at: hour.from, paid: 2, revenue: 70 }]);
  });

  it('reads the day row of a whole covered day and the buckets of the edge hours', async () => {
    // A hand change to one bucket shows only where the read takes hourly buckets.
    await db.execute(sql`update stats_buckets set value = value + 1000 where metric = 'orders.revenue' and hour = '2026-11-10T09:00:00Z' and d2 = 'DE' and tenant_id = ${T1}::uuid`);
    expect((await read({ measures: ['revenue'] })).current).toEqual([{ revenue: 1600 }]);
    expect((await read({ measures: ['revenue'], from: at('2026-11-10T09:00:00Z') })).current).toEqual([{ revenue: 2600 }]);
    expect((await read({ measures: ['revenue'], grain: 'hour', from: at('2026-11-10T09:00:00Z'), to: at('2026-11-10T10:00:00Z') })).current).toEqual([{ at: at('2026-11-10T09:00:00Z'), revenue: 1800 }]);
  });

  it('runs one named statement per read', async () => {
    const execute = vi.spyOn(db, 'execute');
    await read({ from: at('2026-11-10T09:00:00Z'), to: at('2026-11-12T03:00:00Z'), compare: 'previous', groupBy: ['country'] }, { from: SPAN.from, to: at('2026-11-11T09:30:00Z') });
    expect(execute).toHaveBeenCalledTimes(1);
    const statement = new PgDialect().sqlToQuery((execute.mock.calls[0]?.[0] as SQL).getSQL());
    expect(statement.sql.startsWith('/* stats.read.orders */ ')).toBe(true);
  });

  it('refuses a measure or a dim that the source lacks', async () => {
    await expect(read({ measures: ['refunds'] })).rejects.toMatchObject({ code: 'stats.read.unknown' });
    await expect(read({ groupBy: ['city'] })).rejects.toMatchObject({ code: 'stats.read.unknown' });
    await expect(read({ where: { city: 'Berlin' } })).rejects.toMatchObject({ code: 'stats.read.unknown' });
  });
});

describe('PostgresStatsDriver people', () => {
  const count = (q: Partial<Parameters<PostgresStatsDriver['people']>[2]>, covered: StatWindow | null = SPAN) =>
    driver.people(ctx(covered), source, { tenantId: T1, facts: ['payers'], from: SPAN.from, to: SPAN.to, ...q });

  beforeEach(async () => {
    await store();
  });

  it('counts each person once over several days and per group', async () => {
    expect((await count({})).current).toEqual([{ payers: 3 }]);
    expect((await count({ groupBy: ['country'] })).current).toEqual([
      { country: 'DE', payers: 3 },
      { country: 'FR', payers: 1 },
    ]);
  });

  it('counts the previous window and the live days outside the coverage', async () => {
    const covered = { from: SPAN.from, to: at('2026-11-11T06:00:00Z') };
    await driver.reset(db, source);
    await driver.applyPeople(db, source, [{ from: SPAN.from, to: at('2026-11-11T00:00:00Z') }], people(SPAN));
    const answer = await count({ from: at('2026-11-11T00:00:00Z'), compare: 'previous' }, covered);
    expect(answer.current).toEqual([{ payers: 2 }]);
    expect(answer.previous).toEqual([{ payers: 2 }]);
  });

  it('refuses a window off UTC midnights and an unknown fact or dim', async () => {
    await expect(count({ from: at('2026-11-10T01:00:00Z') })).rejects.toMatchObject({ code: 'stats.people.range' });
    await expect(count({ facts: ['buyers'] })).rejects.toMatchObject({ code: 'stats.people.unknown' });
    await expect(count({ groupBy: ['plan'] })).rejects.toMatchObject({ code: 'stats.people.unknown' });
  });

  it('erases every person row of a subject', async () => {
    expect(await driver.erase(db, 'u1')).toBe(1);
    expect((await persons()).map((p) => p.subject)).toEqual(['u2', 'u2', 'u3']);
  });

  it('folds the rows of a subject onto the keeper with the earlier moment', async () => {
    orders.push(
      { tenant: T1, at: '2026-11-10T15:00:00Z', plan: 'pro', country: 'FR', amount: 10, user: 'u1' },
      { tenant: T1, at: '2026-11-11T07:00:00Z', plan: 'basic', country: 'DE', amount: 5, user: 'u1' },
    );
    await store();
    expect(await driver.fold(db, 'u2', 'u1')).toBe(2);
    expect(await persons()).toEqual([
      { subject: 'u1', day: '2026-11-10T00', d1: 'DE', at: '2026-11-10T09:10' },
      { subject: 'u1', day: '2026-11-10T00', d1: 'FR', at: '2026-11-10T09:40' },
      { subject: 'u1', day: '2026-11-11T00', d1: 'DE', at: '2026-11-11T07:00' },
      { subject: 'u3', day: '2026-11-11T00', d1: 'DE', at: '2026-11-11T08:00' },
    ]);
  });
});

describe('PostgresStatsDriver reset', () => {
  const other = sourceOf('orders_eu');

  beforeEach(async () => {
    await store();
    await store(SPAN, other);
  });

  it('drops every row of the source and keeps the rows of another source', async () => {
    await driver.reset(db, source);
    expect(await driver.held(db, source)).toEqual({ rows: 0 });
    expect(await days('orders.paid')).toEqual([]);
    expect(await select(sql`select 1 from stats_person_days where fact = 'orders.payers'`)).toEqual([]);
    expect(await driver.held(db, other)).toEqual({ rows: 11 });
  });

  it('keeps the hours, days and person rows before the cut', async () => {
    await driver.reset(db, source, { keepBefore: at('2026-11-10T12:00:00Z') });
    expect(await buckets('orders.revenue')).toEqual([
      { hour: '2026-11-10T09', d1: 'pro', d2: 'DE', value: 500 },
      { hour: '2026-11-10T09', d1: 'pro', d2: 'FR', value: 300 },
    ]);
    expect(await days('orders.revenue')).toEqual([
      { day: '2026-11-10T00', d1: 'pro', d2: 'DE', value: 500 },
      { day: '2026-11-10T00', d1: 'pro', d2: 'FR', value: 300 },
    ]);
    expect((await select<{ fact: string }>(sql`select fact from stats_person_days where fact = 'orders.payers' and tenant_id = ${T1}::uuid`)).length).toBe(2);
  });
});

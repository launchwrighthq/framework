import { col, type Db, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { eq, isNotNull, sql } from 'drizzle-orm';
import { doublePrecision, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, type DeclaredRollup, rollupOf, sum } from '../../../src/services/declare.mts';
import type { ReadQuery } from '../../../src/services/types.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const id = (n: number) => `0190f0f0-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;

const orders = table('app', 'orders', {
  id: col.id(),
  tenantId: col.tenantId(),
  ownerId: uuid(),
  userId: text(),
  plan: text(),
  country: text(),
  amountCents: integer(),
  price: doublePrecision(),
  paidAt: timestamp({ withTimezone: true, mode: 'date' }),
  refundedAt: timestamp({ withTimezone: true, mode: 'date' }),
  localAt: timestamp({ mode: 'date' }),
});
const users = pgTable('users', { id: uuid('id').primaryKey(), plan: text('plan'), score: integer('score') });
const keyless = pgTable('keyless', { tenantId: uuid('tenant_id'), at: timestamp('at', { withTimezone: true }) });
const untenanted = pgTable('untenanted', { id: uuid('id').primaryKey(), at: timestamp('at', { withTimezone: true }) });

const declare = () =>
  rollupOf(orders, {
    key: 'orders',
    at: orders.paidAt,
    where: isNotNull(orders.paidAt),
    dims: { plan: orders.plan, country: orders.country },
    measures: {
      paid: count(),
      revenue: sum(orders.amountCents),
      refunded: count({ where: isNotNull(orders.refundedAt) }),
    },
    people: { payers: { who: orders.userId, dims: ['country'] } },
  });

let db: Db;
beforeAll(async () => {
  db = await createTestDb([orders]);
  const row = (n: number, paidAt: string | null, o: { plan?: string; country?: string; amount?: number; user?: string; refunded?: boolean } = {}) => ({
    id: id(n),
    tenantId: T1,
    userId: o.user ?? null,
    plan: o.plan ?? null,
    country: o.country ?? null,
    amountCents: o.amount ?? null,
    paidAt: paidAt === null ? null : new Date(paidAt),
    refundedAt: o.refunded === true ? new Date('2026-11-12T00:00:00Z') : null,
  });
  await db.insert(orders).values([
    row(1, '2026-11-10T08:10:00Z', { plan: 'pro', country: 'DE', amount: 100, user: 'u1' }),
    row(2, '2026-11-10T08:50:00Z', { plan: 'pro', amount: 250, user: 'u2', refunded: true }),
    row(3, '2026-11-10T09:05:00Z', { country: 'FR' }),
    row(4, '2026-11-10T10:30:00Z', { plan: 'pro', amount: 7, user: 'u1' }),
    row(5, null, { plan: 'pro', amount: 9 }),
    row(6, '2026-11-01T12:00:00Z', { plan: 'basic', amount: 3, user: 'u3' }),
  ]);
});
afterAll(async () => {
  await db.close();
});

const window = { from: new Date('2026-11-10T08:00:00Z'), to: new Date('2026-11-10T10:00:00Z') };
const utc = (column: string) => sql.raw(`to_char(p.${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI')`);

async function projected(r: DeclaredRollup, on: Db = db) {
  const result = await on.execute(
    sql`select p.tenant_id, ${utc('hour')} as hour, p.key, p.measure, p.d1, p.d2, p.d3, p.d4, p.value::int as value from (${r.rows(on, window)}) as p order by p.key, p.measure`,
  );
  return result.rows;
}

function thrown(fn: () => unknown): LaunchwrightError {
  try {
    fn();
  } catch (error) {
    if (error instanceof LaunchwrightError) return error;
    throw error;
  }
  throw new Error('expected a LaunchwrightError');
}

describe('rollupOf', () => {
  it('projects one row per source row and counted measure in the window', async () => {
    expect(await projected(declare())).toEqual([
      { tenant_id: T1, hour: '2026-11-10T08:00', key: id(1), measure: 'paid', d1: 'pro', d2: 'DE', d3: '', d4: '', value: 1 },
      { tenant_id: T1, hour: '2026-11-10T08:00', key: id(1), measure: 'revenue', d1: 'pro', d2: 'DE', d3: '', d4: '', value: 100 },
      { tenant_id: T1, hour: '2026-11-10T08:00', key: id(2), measure: 'paid', d1: 'pro', d2: '', d3: '', d4: '', value: 1 },
      { tenant_id: T1, hour: '2026-11-10T08:00', key: id(2), measure: 'refunded', d1: 'pro', d2: '', d3: '', d4: '', value: 1 },
      { tenant_id: T1, hour: '2026-11-10T08:00', key: id(2), measure: 'revenue', d1: 'pro', d2: '', d3: '', d4: '', value: 250 },
      { tenant_id: T1, hour: '2026-11-10T09:00', key: id(3), measure: 'paid', d1: '', d2: 'FR', d3: '', d4: '', value: 1 },
    ]);
  });

  it('keeps UTC hours in a session with a half-hour time zone', async () => {
    const rows = await db.transaction(async (tx) => {
      await tx.execute(sql`set local time zone 'Asia/Kolkata'`);
      return projected(declare(), tx);
    });
    expect(rows.map((r) => r['hour'])).toEqual(['2026-11-10T08:00', '2026-11-10T08:00', '2026-11-10T08:00', '2026-11-10T08:00', '2026-11-10T08:00', '2026-11-10T09:00']);
  });

  it('joins a composite primary key with a bar in the row key', async () => {
    const keyed = pgTable('keyed', { tenantId: uuid('tenant_id').notNull(), a: text('a').notNull(), b: text('b').notNull(), at: timestamp('at', { withTimezone: true }) }, (t) => [
      primaryKey({ columns: [t.a, t.b] }),
    ]);
    const r = rollupOf(keyed, { key: 'keyed', at: keyed.at, measures: { n: count() } });
    await db.execute(sql`create table keyed (tenant_id uuid not null, a text not null, b text not null, at timestamptz, primary key (a, b))`);
    await db.execute(sql`insert into keyed values (${T1}, 'x', 'y', '2026-11-10T08:15:00Z')`);
    const rows = (await db.execute(sql`select rk.key from (${r.rows(db, window)}) as rk`)).rows;
    expect(rows).toEqual([{ key: 'x|y' }]);
  });

  it('projects one person row per fact with a subject', async () => {
    const r = declare();
    const people = r.peopleRows(db, window);
    expect(people).not.toBeNull();
    const rows = (await db.execute(sql`select p.tenant_id, p.fact, p.subject, p.d1, p.d2, ${utc('at')} as at from (${people}) as p order by p.subject`)).rows;
    expect(rows).toEqual([
      { tenant_id: T1, fact: 'payers', subject: 'u1', d1: 'DE', d2: '', at: '2026-11-10T08:10' },
      { tenant_id: T1, fact: 'payers', subject: 'u2', d1: '', d2: '', at: '2026-11-10T08:50' },
    ]);
    expect(r.facts).toEqual(['payers']);
    expect(r.factDims).toEqual({ payers: ['country'] });
  });

  it('gives no person rows to a rollup without facts', () => {
    const r = rollupOf(orders, { key: 'plain', at: orders.paidAt, measures: { paid: count() } });
    expect(r.peopleRows(db, window)).toBeNull();
    expect(r.facts).toEqual([]);
  });

  it('finds the first fact under the where of the rollup', async () => {
    expect(await declare().first(db)).toEqual(new Date('2026-11-01T12:00:00Z'));
    const pro = rollupOf(orders, { key: 'pro', at: orders.paidAt, where: eq(orders.plan, 'pro'), measures: { paid: count() } });
    expect(await pro.first(db)).toEqual(new Date('2026-11-10T08:10:00Z'));
    const none = rollupOf(orders, { key: 'none', at: orders.paidAt, where: eq(orders.plan, 'none'), measures: { paid: count() } });
    expect(await none.first(db)).toBeNull();
  });

  it('fills the defaults of a declaration', () => {
    const r = declare();
    expect(r).toMatchObject({ kind: 'declared', key: 'orders', dims: ['plan', 'country'], measures: ['paid', 'revenue', 'refunded'], trailingHours: 2, backfillDays: 7, retainedDays: null, driver: null });
    const set = rollupOf(orders, { key: 'set', at: orders.paidAt, measures: { paid: count() }, trailingHours: 3, backfillDays: 2, retainedDays: 90, driver: 'fake' });
    expect(set).toMatchObject({ trailingHours: 3, backfillDays: 2, retainedDays: 90, driver: 'fake' });
  });

  it('types a read by the declared measure and dim names', () => {
    const r = declare();
    type M = (typeof r.measures)[number];
    type D = (typeof r.dims)[number];
    const good: ReadQuery<M, D> = { tenantId: T1, measures: ['paid', 'revenue'], from: window.from, to: window.to, groupBy: ['plan'] };
    const bad: ReadQuery<M, D> = {
      tenantId: T1,
      // @ts-expect-error a measure the rollup does not declare
      measures: ['nope'],
      from: window.from,
      to: window.to,
    };
    expect([r.measures, good.measures, bad.measures]).toEqual([['paid', 'revenue', 'refunded'], ['paid', 'revenue'], ['nope']]);
    expect(() =>
      rollupOf(orders, {
        key: 'typed',
        at: orders.paidAt,
        dims: { plan: orders.plan },
        measures: { paid: count() },
        // @ts-expect-error a fact dim that is not a dim of the rollup
        people: { payers: { who: orders.userId, dims: ['country'] } },
      }),
    ).toThrow(LaunchwrightError);
  });
});

describe('rollupOf version', () => {
  it('gives one version to one declaration', () => {
    expect(declare().version).toMatch(/^[0-9a-f]{12}$/);
    expect(declare().version).toBe(declare().version);
  });

  it('gives another version for each changed field', () => {
    const base = { key: 'v', at: orders.paidAt, dims: { plan: orders.plan }, measures: { paid: count() }, people: { payers: { who: orders.userId } } };
    const versions = [
      rollupOf(orders, base),
      rollupOf(orders, { ...base, at: orders.refundedAt }),
      rollupOf(orders, { ...base, where: isNotNull(orders.plan) }),
      rollupOf(orders, { ...base, dims: { plan: orders.country } }),
      rollupOf(orders, { ...base, measures: { paid: count(), revenue: sum(orders.amountCents) } }),
      rollupOf(orders, { ...base, measures: { paid: count({ where: isNotNull(orders.plan) }) } }),
      rollupOf(orders, { ...base, people: { payers: { who: orders.country } } }),
      rollupOf(orders, { ...base, tenant: orders.ownerId }),
    ].map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
  });
});

describe('rollupOf validation', () => {
  const ok = { at: orders.paidAt, measures: { paid: count() } };
  const cases: Array<{ name: string; make: () => unknown; code: string; says: string }> = [
    { name: 'a key with capitals', make: () => rollupOf(orders, { ...ok, key: 'Orders' }), code: 'stats.rollup.invalid', says: 'lower case' },
    {
      name: 'five dims',
      make: () => rollupOf(orders, { ...ok, key: 'k', dims: { a: orders.plan, b: orders.plan, c: orders.plan, d: orders.plan, e: orders.plan } }),
      code: 'stats.rollup.invalid',
      says: 'at most 4',
    },
    { name: 'no measure', make: () => rollupOf(orders, { key: 'k', at: orders.paidAt, measures: {} }), code: 'stats.rollup.invalid', says: 'no measure' },
    { name: 'a dim named as a measure', make: () => rollupOf(orders, { ...ok, key: 'k', dims: { paid: orders.plan } }), code: 'stats.rollup.invalid', says: '"paid" is both' },
    {
      name: 'three fact dims',
      make: () =>
        rollupOf(orders, { ...ok, key: 'k', dims: { a: orders.plan, b: orders.country, c: orders.userId }, people: { p: { who: orders.userId, dims: ['a', 'b', 'c'] } } }),
      code: 'stats.rollup.invalid',
      says: 'at most 2',
    },
    { name: 'an at without a time zone', make: () => rollupOf(orders, { ...ok, key: 'k', at: orders.localAt }), code: 'stats.rollup.invalid', says: 'with time zone' },
    { name: 'a foreign where', make: () => rollupOf(orders, { ...ok, key: 'k', where: eq(users.plan, 'pro') }), code: 'stats.rollup.foreign', says: 'field "where" reads column "users"."plan"' },
    {
      name: 'a foreign column nested in a dim',
      make: () => rollupOf(orders, { ...ok, key: 'k', dims: { plan: sql`lower(coalesce(${orders.plan}, ${sql`${users.plan}`}))` } }),
      code: 'stats.rollup.foreign',
      says: 'field "dims.plan" reads column "users"."plan"',
    },
    { name: 'a foreign sum', make: () => rollupOf(orders, { ...ok, key: 'k', measures: { s: sum(users.score) } }), code: 'stats.rollup.foreign', says: 'field "measures.s"' },
    { name: 'a foreign person', make: () => rollupOf(orders, { ...ok, key: 'k', people: { p: { who: users.id } } }), code: 'stats.rollup.foreign', says: 'field "people.p"' },
    { name: 'a table with no tenant', make: () => rollupOf(untenanted, { key: 'k', at: untenanted.at, measures: { n: count() } }), code: 'stats.rollup.tenant', says: 'tenant' },
    { name: 'a table with no primary key', make: () => rollupOf(keyless, { key: 'k', at: keyless.at, measures: { n: count() } }), code: 'stats.rollup.key', says: 'no primary key' },
  ];
  it.each(cases)('refuses a declaration with $name', ({ make, code, says }) => {
    const error = thrown(make);
    expect(error.code).toBe(code);
    expect(error.message).toContain(says);
  });

  it('refuses a sum of a column that is not an integer', () => {
    const error = thrown(() => sum(orders.price));
    expect(error.code).toBe('stats.rollup.sum');
    expect(error.message).toContain('double precision');
  });

  it('refuses a subquery of another table in a where', () => {
    const error = thrown(() => rollupOf(orders, { ...ok, key: 'k', where: sql`exists (select 1 from ${users})` }));
    expect(error.code).toBe('stats.rollup.foreign');
    expect(error.message).toContain('table "users"');
  });
});

import assert from 'node:assert/strict';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { LaunchwrightError, moduleFixture, systemClock } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { type SQL, sql } from 'drizzle-orm';
import { type ReadContext, STATS_SPEC_VERSION, type StatsDriver } from '../drivers/stats/contract.mts';
import { statsTables } from '../schema/index.mts';
import { HOUR_MS, type StatSource, type StatWindow } from '../services/types.mts';

export const CONTRACT_TENANT = '0190f0f0-0000-7000-8000-0000000000a1';
const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000a2';

/** One source row of the contract: an order, projected as measures `paid` (1) and `revenue`. */
interface Order {
  key: string;
  tenantId: string;
  at: Date;
  plan: string;
  country: string;
  revenue: number;
}

/** One person fact of the contract. */
interface Payer {
  tenantId: string;
  subject: string;
  at: Date;
  country: string;
}

const at = (iso: string): Date => new Date(`${iso}Z`);
const win = (from: string, to: string): StatWindow => ({ from: at(from), to: at(to) });

const ORDERS: readonly Order[] = [
  { key: 'o7', tenantId: CONTRACT_TENANT, at: at('2026-11-09T20:10:00'), plan: 'pro', country: 'DE', revenue: 400 },
  { key: 'o1', tenantId: CONTRACT_TENANT, at: at('2026-11-10T09:05:00'), plan: 'pro', country: 'DE', revenue: 1000 },
  { key: 'o2', tenantId: CONTRACT_TENANT, at: at('2026-11-10T09:40:00'), plan: 'basic', country: 'DE', revenue: 500 },
  { key: 'o3', tenantId: CONTRACT_TENANT, at: at('2026-11-10T14:00:00'), plan: 'pro', country: 'FR', revenue: 1200 },
  { key: 'o4', tenantId: CONTRACT_TENANT, at: at('2026-11-11T03:30:00'), plan: 'pro', country: 'DE', revenue: 900 },
  { key: 'o5', tenantId: CONTRACT_TENANT, at: at('2026-11-11T22:15:00'), plan: 'basic', country: 'FR', revenue: 300 },
  { key: 'o6', tenantId: OTHER_TENANT, at: at('2026-11-10T09:20:00'), plan: 'pro', country: 'DE', revenue: 7000 },
];

const PAYERS: readonly Payer[] = [
  { tenantId: CONTRACT_TENANT, subject: 'u1', at: at('2026-11-10T08:00:00'), country: 'DE' },
  { tenantId: CONTRACT_TENANT, subject: 'u1', at: at('2026-11-10T19:00:00'), country: 'DE' },
  { tenantId: CONTRACT_TENANT, subject: 'u2', at: at('2026-11-10T11:00:00'), country: 'FR' },
  { tenantId: CONTRACT_TENANT, subject: 'u1', at: at('2026-11-11T09:00:00'), country: 'FR' },
  { tenantId: CONTRACT_TENANT, subject: 'u3', at: at('2026-11-11T13:00:00'), country: 'DE' },
  { tenantId: OTHER_TENANT, subject: 'u9', at: at('2026-11-10T10:00:00'), country: 'DE' },
];

/** Every order and payer lies in this span. */
const SPAN = win('2026-11-09T00:00:00', '2026-11-12T00:00:00');

const inWindow = (t: Date, w: StatWindow): boolean => t >= w.from && t < w.to;

function projection(orders: readonly Order[]): SQL {
  const empty = sql`select null::uuid as tenant_id, null::timestamptz as hour, ''::text as key, ''::text as measure, ''::text as d1, ''::text as d2, ''::text as d3, ''::text as d4, 0::bigint as value where false`;
  if (orders.length === 0) return empty;
  const values = orders.flatMap((o) =>
    (
      [
        ['paid', 1],
        ['revenue', o.revenue],
      ] as const
    ).map(
      ([measure, value]) =>
        sql`(${o.tenantId}::uuid, date_trunc('hour', ${o.at.toISOString()}::timestamptz at time zone 'UTC') at time zone 'UTC', ${o.key}::text, ${measure}::text, ${o.plan}::text, ${o.country}::text, ''::text, ''::text, ${value}::bigint)`,
    ),
  );
  return sql`select * from (values ${sql.join(values, sql`, `)}) as v(tenant_id, hour, key, measure, d1, d2, d3, d4, value)`;
}

function personProjection(payers: readonly Payer[]): SQL {
  const empty = sql`select null::uuid as tenant_id, ''::text as fact, ''::text as subject, ''::text as d1, ''::text as d2, null::timestamptz as at where false`;
  if (payers.length === 0) return empty;
  const values = payers.map((p) => sql`(${p.tenantId}::uuid, 'payers'::text, ${p.subject}::text, ${p.country}::text, ''::text, ${p.at.toISOString()}::timestamptz)`);
  return sql`select * from (values ${sql.join(values, sql`, `)}) as v(tenant_id, fact, subject, d1, d2, at)`;
}

const ordersIn = (w: StatWindow, orders: readonly Order[] = ORDERS): Order[] => orders.filter((o) => inWindow(o.at, w));
const payersIn = (w: StatWindow, payers: readonly Payer[] = PAYERS): Payer[] => payers.filter((p) => inWindow(p.at, w));

/** The source of the contract. The engine owns `rows` and the rest; a driver reads only its shape. */
export const contractSource: StatSource = {
  key: 'contract_orders',
  kind: 'custom',
  version: '1',
  dims: ['plan', 'country'],
  measures: ['paid', 'revenue'],
  facts: ['payers'],
  factDims: { payers: ['country'] },
  trailingHours: 48,
  backfillDays: 7,
  retainedDays: null,
  driver: null,
  rows: (_db, w) => projection(ordersIn(w)),
  peopleRows: (_db, w) => personProjection(payersIn(w)),
  first: async () => ORDERS[0]?.at ?? null,
  triggerSql: () => null,
};

function context(db: Db, covered: StatWindow | null, opts: { orders?: readonly Order[]; payers?: readonly Payer[] | null } = {}): ReadContext {
  const payers = opts.payers;
  return {
    db,
    covered,
    live: (w) => projection(ordersIn(w, opts.orders)),
    livePeople: (w) => (payers === null ? null : personProjection(payersIn(w, payers))),
  };
}

async function withDb(run: (db: Db) => Promise<void>): Promise<void> {
  const db = await createTestDb(statsTables);
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

/** Applies every order and payer of `SPAN`. */
async function applyAll(d: StatsDriver, db: Db): Promise<void> {
  await d.apply(db, contractSource, [SPAN], projection(ordersIn(SPAN)));
  await d.applyPeople(db, contractSource, [SPAN], personProjection(payersIn(SPAN)));
}

/** The expected sums of the contract tenant over `w`, from the order list. */
function sums(w: StatWindow, keep: (o: Order) => boolean = () => true): { paid: number; revenue: number } {
  const hit = ordersIn(w).filter((o) => o.tenantId === CONTRACT_TENANT && keep(o));
  return { paid: hit.length, revenue: hit.reduce((n, o) => n + o.revenue, 0) };
}

const sorted = <T,>(rows: readonly T[]): T[] => [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

async function rejectsWith(code: string, fn: () => Promise<unknown>): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof LaunchwrightError, `expected LaunchwrightError ${code}, got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

const MEASURES = ['paid', 'revenue'] as const;
const DAY2 = win('2026-11-10T00:00:00', '2026-11-12T00:00:00');

/**
 * The contract suite of the `stats` driver kind. Each case opens its own PGlite database.
 * Every driver runs it: `runContract(statsContract, () => new MyStatsDriver(...))`.
 */
export const statsContract = defineContract<StatsDriver>('stats', STATS_SPEC_VERSION, [
  {
    name: 'read sums totals, groups and a where filter',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const ctx = context(db, SPAN);
        const q = { tenantId: CONTRACT_TENANT, measures: MEASURES, ...DAY2 };
        assert.deepEqual((await d.read(ctx, contractSource, q)).current, [sums(DAY2)]);
        const byPlan = await d.read(ctx, contractSource, { ...q, groupBy: ['plan'] });
        assert.deepEqual(sorted(byPlan.current), sorted(['basic', 'pro'].map((plan) => ({ plan, ...sums(DAY2, (o) => o.plan === plan) }))));
        const de = await d.read(ctx, contractSource, { ...q, measures: ['revenue'], groupBy: ['plan'], where: { country: 'DE' } });
        const deRows = ['basic', 'pro'].map((plan) => ({ plan, revenue: sums(DAY2, (o) => o.plan === plan && o.country === 'DE').revenue }));
        assert.deepEqual(sorted(de.current), sorted(deRows));
      });
    },
  },
  {
    name: 'read gives a zero row for an empty total and refuses an unknown name',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const ctx = context(db, SPAN);
        const q = { tenantId: CONTRACT_TENANT, measures: MEASURES, ...win('2026-11-01T00:00:00', '2026-11-02T00:00:00') };
        assert.deepEqual((await d.read(ctx, contractSource, q)).current, [{ paid: 0, revenue: 0 }]);
        await rejectsWith('stats.read.unknown', () => d.read(ctx, contractSource, { ...q, measures: ['refunds'] }));
        await rejectsWith('stats.read.unknown', () => d.read(ctx, contractSource, { ...q, groupBy: ['city'] }));
        await rejectsWith('stats.read.unknown', () => d.read(ctx, contractSource, { ...q, where: { city: 'Paris' } }));
      });
    },
  },
  {
    name: 'read gives one row per UTC hour or day of a series',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const ctx = context(db, SPAN);
        const days = await d.read(ctx, contractSource, { tenantId: CONTRACT_TENANT, measures: MEASURES, ...DAY2, grain: 'day' });
        const dayRows = ['2026-11-10', '2026-11-11'].map((day) => ({ at: at(`${day}T00:00:00`), ...sums(win(`${day}T00:00:00`, `${day}T23:59:59.999`)) }));
        assert.deepEqual(days.current, dayRows);
        const hours = win('2026-11-10T08:00:00', '2026-11-10T11:00:00');
        const hourly = await d.read(ctx, contractSource, { tenantId: CONTRACT_TENANT, measures: ['paid'], ...hours, grain: 'hour' });
        const hourRows = [8, 9, 10].map((h) => {
          const from = new Date(hours.from.getTime() + (h - 8) * HOUR_MS);
          return { at: from, paid: sums({ from, to: new Date(from.getTime() + HOUR_MS) }).paid };
        });
        assert.deepEqual(hourly.current, hourRows);
      });
    },
  },
  {
    name: 'compare previous equals a read of the window before',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const ctx = context(db, SPAN);
        const q = { tenantId: CONTRACT_TENANT, measures: MEASURES, groupBy: ['plan'] };
        const both = await d.read(ctx, contractSource, { ...q, ...win('2026-11-11T00:00:00', '2026-11-12T00:00:00'), compare: 'previous' });
        const before = await d.read(ctx, contractSource, { ...q, ...win('2026-11-10T00:00:00', '2026-11-11T00:00:00') });
        assert.ok(both.previous !== undefined, 'compare gave no previous rows');
        assert.deepEqual(sorted(both.previous), sorted(before.current));
        const custom = await d.read(ctx, contractSource, { ...q, ...win('2026-11-11T00:00:00', '2026-11-12T00:00:00'), compare: win('2026-11-10T00:00:00', '2026-11-11T00:00:00') });
        assert.deepEqual(sorted(custom.previous ?? []), sorted(before.current));
      });
    },
  },
  {
    name: 'a repeated apply changes nothing',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const ctx = context(db, SPAN);
        const q = { tenantId: CONTRACT_TENANT, measures: MEASURES, ...SPAN, groupBy: ['plan', 'country'] };
        const first = await d.read(ctx, contractSource, q);
        const held = await d.held(db, contractSource);
        assert.equal(await d.apply(db, contractSource, [SPAN], projection(ordersIn(SPAN))), 0);
        assert.equal(await d.applyPeople(db, contractSource, [SPAN], personProjection(payersIn(SPAN))), 0);
        assert.deepEqual(sorted((await d.read(ctx, contractSource, q)).current), sorted(first.current));
        assert.deepEqual(await d.held(db, contractSource), held);
      });
    },
  },
  {
    name: 'a row missing from a later apply of the same hour is gone',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const hour = win('2026-11-10T09:00:00', '2026-11-10T10:00:00');
        const kept = ordersIn(hour).filter((o) => o.key !== 'o2');
        assert.ok((await d.apply(db, contractSource, [hour], projection(kept))) > 0, 'the apply reported no change');
        const ctx = context(db, SPAN, { orders: [] });
        const q = { tenantId: CONTRACT_TENANT, measures: MEASURES };
        assert.deepEqual((await d.read(ctx, contractSource, { ...q, ...hour })).current, [sums(hour, (o) => o.key !== 'o2')]);
        assert.deepEqual((await d.read(ctx, contractSource, { ...q, ...SPAN })).current, [sums(SPAN, (o) => o.key !== 'o2')]);
      });
    },
  },
  {
    name: 'live rows outside the covered span are added',
    async run(d) {
      await withDb(async (db) => {
        const covered = win('2026-11-10T00:00:00', '2026-11-11T00:00:00');
        await d.apply(db, contractSource, [covered], projection(ordersIn(covered)));
        const ctx = context(db, covered);
        const q = { tenantId: CONTRACT_TENANT, measures: MEASURES, ...SPAN };
        assert.deepEqual((await d.read(ctx, contractSource, q)).current, [sums(SPAN)]);
        const live = await d.read(context(db, null), contractSource, q);
        assert.deepEqual(live.current, [sums(SPAN)]);
      });
    },
  },
  {
    name: 'people counts exact distinct subjects with a group',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const ctx = context(db, SPAN);
        const q = { tenantId: CONTRACT_TENANT, facts: ['payers'], ...DAY2 };
        // u1 pays in DE and in FR, so the groups add up to more than the total.
        assert.deepEqual((await d.people(ctx, contractSource, q)).current, [{ payers: 3 }]);
        const byCountry = await d.people(ctx, contractSource, { ...q, groupBy: ['country'] });
        assert.deepEqual(sorted(byCountry.current), sorted([{ country: 'DE', payers: 2 }, { country: 'FR', payers: 2 }]));
        const compared = await d.people(ctx, contractSource, { ...q, ...win('2026-11-11T00:00:00', '2026-11-12T00:00:00'), compare: 'previous' });
        assert.deepEqual(compared.current, [{ payers: 2 }]);
        assert.deepEqual(compared.previous, [{ payers: 2 }]);
        await rejectsWith('stats.people.range', () => d.people(ctx, contractSource, { ...q, from: at('2026-11-10T05:00:00') }));
        await rejectsWith('stats.people.unknown', () => d.people(ctx, contractSource, { ...q, facts: ['visitors'] }));
        await rejectsWith('stats.people.unknown', () => d.people(ctx, contractSource, { ...q, groupBy: ['plan'] }));
      });
    },
  },
  {
    name: 'erase removes every person row of a subject',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const ctx = context(db, SPAN, { payers: [] });
        const q = { tenantId: CONTRACT_TENANT, facts: ['payers'], ...DAY2 };
        // u1 holds one row on each of the two days: its two payments of the first day share a country.
        assert.equal(await d.erase(db, 'u1'), 2);
        assert.deepEqual((await d.people(ctx, contractSource, q)).current, [{ payers: 2 }]);
        assert.equal(await d.erase(db, 'u1'), 0);
      });
    },
  },
  {
    name: 'fold moves the rows of a subject onto the keeper',
    async run(d) {
      await withDb(async (db) => {
        const days = win('2026-11-10T00:00:00', '2026-11-12T00:00:00');
        const payers: Payer[] = [
          { tenantId: CONTRACT_TENANT, subject: 'early', at: at('2026-11-10T10:00:00'), country: 'DE' },
          { tenantId: CONTRACT_TENANT, subject: 'keeper', at: at('2026-11-10T15:00:00'), country: 'DE' },
          { tenantId: CONTRACT_TENANT, subject: 'early', at: at('2026-11-11T10:00:00'), country: 'DE' },
        ];
        await d.applyPeople(db, contractSource, [days], personProjection(payers));
        const ctx = context(db, days, { payers: null });
        const q = { tenantId: CONTRACT_TENANT, facts: ['payers'], ...days };
        assert.equal(await d.fold(db, 'early', 'keeper'), 2);
        assert.deepEqual((await d.people(ctx, contractSource, q)).current, [{ payers: 1 }]);
        assert.equal(await d.erase(db, 'early'), 0);
        // The two rows of the first day merge into one, so the keeper holds one row per day.
        assert.equal(await d.erase(db, 'keeper'), 2);
      });
    },
  },
  {
    name: 'reset drops the rows and keeps the hours before keepBefore',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const cut = at('2026-11-11T00:00:00');
        await d.reset(db, contractSource, { keepBefore: cut });
        const ctx = context(db, SPAN, { orders: [], payers: [] });
        const q = { tenantId: CONTRACT_TENANT, measures: MEASURES, ...SPAN };
        assert.deepEqual((await d.read(ctx, contractSource, q)).current, [sums({ from: SPAN.from, to: cut })]);
        assert.deepEqual((await d.people(ctx, contractSource, { tenantId: CONTRACT_TENANT, facts: ['payers'], ...SPAN })).current, [{ payers: 2 }]);
        await d.reset(db, contractSource);
        assert.deepEqual((await d.read(ctx, contractSource, q)).current, [{ paid: 0, revenue: 0 }]);
        assert.equal((await d.held(db, contractSource)).rows, 0);
      });
    },
  },
  {
    name: 'asOf is not before the applied data and not after the answer',
    async run(d) {
      await withDb(async (db) => {
        await applyAll(d, db);
        const newest = Math.max(...ORDERS.map((o) => o.at.getTime()), ...PAYERS.map((p) => p.at.getTime()));
        const ctx = context(db, SPAN);
        const read = await d.read(ctx, contractSource, { tenantId: CONTRACT_TENANT, measures: MEASURES, ...SPAN });
        const readDone = systemClock.now();
        const people = await d.people(ctx, contractSource, { tenantId: CONTRACT_TENANT, facts: ['payers'], ...SPAN });
        const peopleDone = systemClock.now();
        assert.ok(read.asOf.getTime() >= newest, `read asOf ${read.asOf.toISOString()} is before the data`);
        assert.ok(read.asOf.getTime() <= readDone, `read asOf ${read.asOf.toISOString()} is after the answer`);
        assert.ok(people.asOf.getTime() >= newest, `people asOf ${people.asOf.toISOString()} is before the data`);
        assert.ok(people.asOf.getTime() <= peopleDone, `people asOf ${people.asOf.toISOString()} is after the answer`);
      });
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/stats.cases.json') });

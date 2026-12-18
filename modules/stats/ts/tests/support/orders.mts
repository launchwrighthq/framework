// A table of orders with one declared rollup over it, and the helpers that compare the rollup's
// reads with a GROUP BY over the table.
import { col, type Db, STATEMENT_BREAKPOINT, table } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { FakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { integer, text, timestamp } from 'drizzle-orm/pg-core';
import { count, PostgresStatsDriver, rollupOf, StatsEngine, type StatWindow, sum } from '../../src/index.mts';

export const T1 = '0190f0f0-0000-7000-8000-000000000001';

/** `n` numbers the rows for batched writes. The rollup does not read it or `note`. */
export const statOrders = table('app', 'stat_orders', {
  id: col.id(),
  tenantId: col.tenantId(),
  n: integer().notNull().default(0),
  plan: text(),
  country: text(),
  amountCents: integer(),
  userId: text(),
  note: text(),
  paidAt: timestamp({ withTimezone: true, mode: 'date' }),
});

export const orderStats = rollupOf(statOrders, {
  key: 'orders',
  at: statOrders.paidAt,
  dims: { plan: statOrders.plan, country: statOrders.country },
  measures: { paid: count(), revenue: sum(statOrders.amountCents) },
  people: { payers: { who: statOrders.userId, dims: ['country'] } },
});

/** Runs the statements of `orderStats.triggerSql(db).install` or `.drop`. */
export async function triggers(db: Db, part: 'install' | 'drop'): Promise<void> {
  for (const statement of orderStats.triggerSql(db)[part].split(STATEMENT_BREAKPOINT)) await db.execute(sql.raw(statement));
}

/** An engine with the `postgres` driver only, with `orderStats` registered. */
export function ordersEngine(db: Db, clock: FakeClock): StatsEngine {
  const postgres = new PostgresStatsDriver();
  const driver = (name: string) => {
    if (name !== 'postgres') throw new LaunchwrightError('test.driver.unknown', `No driver "${name}".`);
    return postgres;
  };
  const engine = new StatsEngine({ db, clock, driver, defaultDriver: 'postgres', maxDimValues: 1000 });
  engine.register(orderStats);
  return engine;
}

export interface OrderInput {
  at: Date;
  plan?: string;
  country?: string;
  amountCents?: number;
  userId?: string;
}

/** Inserts `rows` for tenant T1. Gives the ids in input order. */
export async function insertOrders(db: Db, rows: readonly OrderInput[]): Promise<string[]> {
  const out = await db
    .insert(statOrders)
    .values(
      rows.map((r, i) => ({ tenantId: T1, plan: r.plan ?? 'pro', country: r.country ?? 'DE', amountCents: r.amountCents ?? 100 + i, userId: r.userId ?? `u${i}`, paidAt: r.at })),
    )
    .returning({ id: statOrders.id });
  return out.map((r) => r.id);
}

/** The time of the database server, which the triggers compare with. */
export async function dbTime(db: Db): Promise<Date> {
  const result = await db.execute(sql`select clock_timestamp() as now`);
  return new Date((result.rows[0] as { now: string | Date }).now);
}

/** Sets `clock` to the database time plus `offsetMs`. */
export async function syncClock(db: Db, clock: FakeClock, offsetMs = 0): Promise<void> {
  clock.set(new Date((await dbTime(db)).getTime() + offsetMs).toISOString());
}

/** The marks of `orderStats`: the total and the distinct hours. */
export async function marks(db: Db): Promise<{ rows: number; hours: number }> {
  const result = await db.execute(sql`select count(*)::int as rows, count(distinct hour)::int as hours from stats_marks where source = ${orderStats.key}`);
  return result.rows[0] as { rows: number; hours: number };
}

export type PlanTotals = Record<string, { paid: number; revenue: number }>;

/** `paid` and `revenue` per plan in `w`, by GROUP BY over the table. */
export async function liveByPlan(db: Db, w: StatWindow): Promise<PlanTotals> {
  const result = await db.execute(sql`select coalesce(plan, '') as plan, count(*)::int as paid, coalesce(sum(amount_cents), 0)::int as revenue
    from ${statOrders} where tenant_id = ${T1} and paid_at >= ${w.from} and paid_at < ${w.to} group by 1`);
  return Object.fromEntries((result.rows as Array<{ plan: string; paid: number; revenue: number }>).map((r) => [r.plan, { paid: r.paid, revenue: r.revenue }]));
}

/** `paid` and `revenue` per plan in `w`, by `engine.read`. A plan with no paid row is left out. */
export async function readByPlan(engine: StatsEngine, w: StatWindow): Promise<PlanTotals> {
  const answer = await engine.read(orderStats, { tenantId: T1, measures: ['paid', 'revenue'], from: w.from, to: w.to, groupBy: ['plan'] });
  return Object.fromEntries(answer.current.filter((r) => r.paid > 0).map((r) => [r.plan ?? '', { paid: r.paid, revenue: r.revenue }]));
}

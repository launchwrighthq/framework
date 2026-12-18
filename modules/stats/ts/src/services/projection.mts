// The projection queries of a declared rollup: the rows of a window, the person rows and the first
// fact. Each query reads one table and keeps its rows in the database.
import type { Db } from '@launchwrighthq/db';
import { type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { StatWindow } from '../types.mts';

export interface MeasurePlan {
  name: string;
  /** What one row adds: `1` for a count, the column for a sum. */
  value: SQL;
  where: SQL | null;
}

export interface FactPlan {
  name: string;
  who: SQL;
  where: SQL | null;
  /** The SQL of `d1` and `d2`, at most 2. */
  dims: SQL[];
}

/** A checked declaration, as the projection and the trigger generator read it. */
export interface RollupPlan {
  key: string;
  table: PgTable;
  at: PgColumn;
  where: SQL | null;
  dims: Array<{ name: string; value: SQL }>;
  measures: MeasurePlan[];
  facts: FactPlan[];
  tenant: PgColumn;
  primaryKey: PgColumn[];
  /** Every column that a field reads, the tenant included, in table order. */
  reads: PgColumn[];
  trailingHours: number;
}

/** The UTC hour of a timestamptz, whatever the session time zone. */
export const utcHour = (at: SQLWrapper): SQL => sql`date_trunc('hour', ${at} at time zone 'UTC') at time zone 'UTC'`;

/** A moment as a timestamptz literal parameter. */
export const moment = (at: Date): SQL => sql`${at.toISOString()}::timestamptz`;

/** A dim value as text, with `''` for a null or a missing dim. */
export const dimText = (value: SQLWrapper | undefined): SQL => (value === undefined ? sql`''::text` : sql`coalesce((${value})::text, '')`);

const holds = (where: SQL | null): SQL => (where === null ? sql`true` : sql`(${where})`);

function keyText(plan: RollupPlan): SQL {
  if (plan.primaryKey.length === 1) return sql`(${plan.primaryKey[0]})::text`;
  return sql`concat_ws('|', ${sql.join(
    plan.primaryKey.map((c) => sql`(${c})::text`),
    sql`, `,
  )})`;
}

function inWindow(plan: RollupPlan, window: StatWindow): SQL {
  return sql`${plan.at} >= ${moment(window.from)} and ${plan.at} < ${moment(window.to)} and ${holds(plan.where)}`;
}

/**
 * One row per source row and measure whose `where` holds, with `at` in the window. A null in a
 * summed column adds nothing, so its row is left out.
 */
export function projectRows(plan: RollupPlan, window: StatWindow): SQL {
  const values = sql.join(
    plan.measures.map((m) => sql`(${m.name}::text, (${m.value})::bigint, ${holds(m.where)})`),
    sql`, `,
  );
  const dims = [0, 1, 2, 3].map((i) => dimText(plan.dims[i]?.value));
  return sql`select (${plan.tenant})::uuid as tenant_id, ${utcHour(plan.at)} as hour, ${keyText(plan)} as key, stats_m.measure as measure,
    ${dims[0]} as d1, ${dims[1]} as d2, ${dims[2]} as d3, ${dims[3]} as d4, stats_m.value as value
    from ${plan.table} cross join lateral (values ${values}) as stats_m(measure, value, counts)
    where ${inWindow(plan, window)} and stats_m.counts and stats_m.value is not null`;
}

/** One row per source row and fact whose `where` holds and whose subject is not null. Null with no fact. */
export function projectPeople(plan: RollupPlan, window: StatWindow): SQL | null {
  if (plan.facts.length === 0) return null;
  const values = sql.join(
    plan.facts.map((f) => sql`(${f.name}::text, (${f.who})::text, ${holds(f.where)}, ${dimText(f.dims[0])}, ${dimText(f.dims[1])})`),
    sql`, `,
  );
  return sql`select (${plan.tenant})::uuid as tenant_id, stats_p.fact as fact, stats_p.subject as subject, stats_p.d1 as d1, stats_p.d2 as d2, ${plan.at} as at
    from ${plan.table} cross join lateral (values ${values}) as stats_p(fact, subject, counts, d1, d2)
    where ${inWindow(plan, window)} and stats_p.counts and stats_p.subject is not null`;
}

/** The earliest `at` under the rollup's `where`, or null with no row. */
export async function firstAt(db: Db, plan: RollupPlan): Promise<Date | null> {
  const result = await db.execute(sql`select min(${plan.at}) as first from ${plan.table} where ${holds(plan.where)}`);
  const first = (result.rows[0] as { first: Date | string | null } | undefined)?.first ?? null;
  return first === null ? null : new Date(first);
}

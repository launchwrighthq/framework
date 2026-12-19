// The writes of the `postgres` stats driver. Each write computes the fresh rows of its range, compares
// them with the stored rows by two EXCEPT queries, upserts only the new or changed rows and deletes
// only the vanished rows. A write over unchanged data changes no tuple, so it leaves no dead tuple.
import type { Db } from '@launchwrighthq/db';
import { type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import { statsBuckets, statsDays, statsPersonDays } from '../../schema/index.mts';
import { ceilHour, DAY_MS, floorDay, floorHour, type StatSource, type StatWindow } from '../../services/types.mts';

type Table = typeof statsBuckets | typeof statsDays | typeof statsPersonDays;

/** The rows of a result of `db.execute`. */
export function resultRows<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** `x` truncated to its UTC hour or day, whatever the session time zone. */
export const utcTrunc = (unit: 'hour' | 'day', x: SQL): SQL => sql`(date_trunc(${sql.raw(`'${unit}'`)}, ${x} at time zone 'UTC') at time zone 'UTC')`;

export const ceilDay = (at: Date): Date => new Date(Math.ceil(at.getTime() / DAY_MS) * DAY_MS);

/** `column` inside one of `windows`, `[from, to)`. */
export function inWindows(column: SQL, windows: readonly StatWindow[]): SQL {
  if (windows.length === 0) return sql`false`;
  return sql`(${sql.join(
    windows.map((w) => sql`(${column} >= ${w.from} and ${column} < ${w.to})`),
    sql` or `,
  )})`;
}

/** Sorted windows with the overlapping and adjacent ones merged. */
export function merged(windows: readonly StatWindow[]): StatWindow[] {
  const out: StatWindow[] = [];
  for (const w of [...windows].sort((a, b) => a.from.getTime() - b.from.getTime())) {
    const last = out.at(-1);
    if (last !== undefined && w.from.getTime() <= last.to.getTime()) {
      if (w.to > last.to) last.to = w.to;
    } else if (w.from < w.to) out.push({ from: w.from, to: w.to });
  }
  return out;
}

export const hourSpans = (windows: readonly StatWindow[]): StatWindow[] => merged(windows.map((w) => ({ from: floorHour(w.from), to: ceilHour(w.to) })));
export const daySpans = (windows: readonly StatWindow[]): StatWindow[] => merged(windows.map((w) => ({ from: floorDay(w.from), to: ceilDay(w.to) })));

/** The prefix of every metric and fact of `source`. */
export const prefixOf = (source: StatSource): string => `${source.key}.`;

interface Sync {
  table: Table;
  /** The primary key columns, by SQL name. */
  key: readonly string[];
  /** The columns that a rewrite compares. */
  compared: readonly string[];
  /** Selects the key and compared columns of the stored rows in scope. */
  stored: SQL;
  /** Selects the key and compared columns of the rows that the scope must hold. */
  fresh: SQL;
  /** Extra columns of an inserted or rewritten row, with their values. */
  stamp?: Record<string, SQL>;
}

const names = (columns: readonly string[], alias?: string): SQL => sql.raw(columns.map((c) => (alias === undefined ? c : `${alias}.${c}`)).join(', '));

/** Makes the stored rows of the scope equal to `fresh`, touching only the rows that differ. Gives the rows written or deleted. */
async function syncRows(db: Db, s: Sync): Promise<number> {
  const all = [...s.key, ...s.compared];
  const stamp = Object.entries(s.stamp ?? {});
  const insertColumns = names([...all, ...stamp.map(([c]) => c)]);
  const insertValues = sql.join([names(all, 'changed'), ...stamp.map(([, v]) => v)], sql`, `);
  const set = sql.raw([...s.compared, ...stamp.map(([c]) => c)].map((c) => `${c} = excluded.${c}`).join(', '));
  const differs = sql.raw(s.compared.map((c) => `t.${c} is distinct from excluded.${c}`).join(' or '));
  const match = sql.raw(s.key.map((c) => `t.${c} = vanished.${c}`).join(' and '));
  const result = await db.execute(sql`
    with fresh as (${s.fresh}),
    stored as (${s.stored}),
    changed as (select ${names(all)} from fresh except select ${names(all)} from stored),
    vanished as (select ${names(s.key)} from stored except select ${names(s.key)} from fresh),
    gone as (delete from ${s.table} as t using vanished where ${match} returning 1),
    put as (
      insert into ${s.table} as t (${insertColumns}) select ${insertValues} from changed
      on conflict (${names(s.key)}) do update set ${set} where ${differs}
      returning 1
    )
    select (select count(*) from put)::int as put, (select count(*) from gone)::int as gone`);
  const row = resultRows<{ put: number; gone: number }>(result)[0];
  return Number(row?.put ?? 0) + Number(row?.gone ?? 0);
}

const BUCKET_KEY = ['tenant_id', 'metric', 'hour', 'd1', 'd2', 'd3', 'd4'] as const;
const DAY_KEY = ['tenant_id', 'metric', 'day', 'd1', 'd2', 'd3', 'd4'] as const;
const PERSON_KEY = ['tenant_id', 'fact', 'day', 'subject', 'd1', 'd2'] as const;
const dimText = (column: string): SQL => sql.raw(`coalesce(src.${column}::text, '')`);

/** Replaces the hourly buckets of `hours` with the sums of the projection `rows`. */
export function syncHours(db: Db, source: StatSource, hours: readonly StatWindow[], rows: SQLWrapper): Promise<number> {
  const prefix = prefixOf(source);
  const fresh = sql`
    select tenant_id, metric, hour, d1, d2, d3, d4, sum(value)::bigint as value
    from (
      select src.tenant_id::uuid as tenant_id, ${prefix}::text || src.measure::text as metric, ${utcTrunc('hour', sql`src.hour`)} as hour,
        ${dimText('d1')} as d1, ${dimText('d2')} as d2, ${dimText('d3')} as d3, ${dimText('d4')} as d4, src.value::bigint as value
      from (${rows}) as src
    ) as p
    where ${inWindows(sql`p.hour`, hours)}
    group by 1, 2, 3, 4, 5, 6, 7
    having sum(value) <> 0`;
  const stored = sql`select ${names([...BUCKET_KEY, 'value'])} from ${statsBuckets} where starts_with(metric, ${prefix}) and ${inWindows(sql`hour`, hours)}`;
  return syncRows(db, { table: statsBuckets, key: BUCKET_KEY, compared: ['value'], stored, fresh, stamp: { updated_at: sql`now()` } });
}

/** Rewrites the day rows of `days` (whole UTC days) as the sums of their stored hourly buckets. */
export function syncDays(db: Db, source: StatSource, days: readonly StatWindow[]): Promise<number> {
  const prefix = prefixOf(source);
  const fresh = sql`
    select tenant_id, metric, ${utcTrunc('day', sql`hour`)} as day, d1, d2, d3, d4, sum(value)::bigint as value
    from ${statsBuckets}
    where starts_with(metric, ${prefix}) and ${inWindows(sql`hour`, days)}
    group by 1, 2, 3, 4, 5, 6, 7
    having sum(value) <> 0`;
  const stored = sql`select ${names([...DAY_KEY, 'value'])} from ${statsDays} where starts_with(metric, ${prefix}) and ${inWindows(sql`day`, days)}`;
  return syncRows(db, { table: statsDays, key: DAY_KEY, compared: ['value'], stored, fresh, stamp: { updated_at: sql`now()` } });
}

/** Replaces the person rows of `days` (whole UTC days) with the first moment of each person row of `rows`. */
export function syncPeople(db: Db, source: StatSource, days: readonly StatWindow[], rows: SQLWrapper): Promise<number> {
  const prefix = prefixOf(source);
  const fresh = sql`
    select tenant_id, fact, day, subject, d1, d2, min(at) as at
    from (
      select src.tenant_id::uuid as tenant_id, ${prefix}::text || src.fact::text as fact, ${utcTrunc('day', sql`src.at`)} as day,
        src.subject::text as subject, ${dimText('d1')} as d1, ${dimText('d2')} as d2, src.at as at
      from (${rows}) as src
      where src.subject is not null and src.at is not null
    ) as p
    where ${inWindows(sql`p.at`, days)}
    group by 1, 2, 3, 4, 5, 6`;
  const stored = sql`select ${names([...PERSON_KEY, 'at'])} from ${statsPersonDays} where starts_with(fact, ${prefix}) and ${inWindows(sql`day`, days)}`;
  return syncRows(db, { table: statsPersonDays, key: PERSON_KEY, compared: ['at'], stored, fresh });
}

/** Drops the buckets, day rows and person rows of `source`; with `keepBefore`, only those at or after it. */
export async function resetSource(db: Db, source: StatSource, keepBefore: Date | undefined): Promise<void> {
  const prefix = prefixOf(source);
  const after = (column: string, at: Date | undefined): SQL => (at === undefined ? sql`` : sql` and ${sql.raw(column)} >= ${at}`);
  await db.execute(sql`delete from ${statsBuckets} where starts_with(metric, ${prefix})${after('hour', keepBefore)}`);
  await db.execute(sql`delete from ${statsDays} where starts_with(metric, ${prefix})${after('day', keepBefore === undefined ? undefined : floorDay(keepBefore))}`);
  await db.execute(sql`delete from ${statsPersonDays} where starts_with(fact, ${prefix})${after('at', keepBefore)}`);
  // A cut inside a day keeps the hours of that day before the cut, so its day row is their sum again.
  if (keepBefore !== undefined && keepBefore.getTime() % DAY_MS !== 0) {
    const day = floorDay(keepBefore);
    await syncDays(db, source, [{ from: day, to: new Date(day.getTime() + DAY_MS) }]);
  }
}

/** Removes every person row of `subject`. Gives the rows removed. */
export async function eraseSubject(db: Db, subject: string): Promise<number> {
  const result = await db.execute(sql`with gone as (delete from ${statsPersonDays} where subject = ${subject} returning 1) select count(*)::int as n from gone`);
  return Number(resultRows<{ n: number }>(result)[0]?.n ?? 0);
}

/** Moves the person rows of `from` onto `to`. On a key that `to` holds already, the earlier `at` stays. */
export async function foldSubject(db: Db, from: string, to: string): Promise<number> {
  if (from === to) return 0;
  const result = await db.execute(sql`
    with moved as (delete from ${statsPersonDays} where subject = ${from} returning tenant_id, fact, day, d1, d2, at),
    put as (
      insert into ${statsPersonDays} as t (tenant_id, fact, day, subject, d1, d2, at)
      select tenant_id, fact, day, ${to}::text, d1, d2, at from moved
      on conflict (${names(PERSON_KEY)}) do update set at = excluded.at where excluded.at < t.at
      returning 1
    )
    select (select count(*) from moved)::int as n, (select count(*) from put)::int as put`);
  return Number(resultRows<{ n: number }>(result)[0]?.n ?? 0);
}

/** The count of the hourly buckets of `source`. */
export async function heldRows(db: Db, source: StatSource): Promise<number> {
  const result = await db.execute(sql`select count(*)::int as n from ${statsBuckets} where starts_with(metric, ${prefixOf(source)})`);
  return Number(resultRows<{ n: number }>(result)[0]?.n ?? 0);
}

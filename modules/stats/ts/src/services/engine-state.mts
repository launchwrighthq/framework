// The engine's reads and writes of its own tables and of the Postgres catalog: the state row of a
// source, the open transactions, the trigger comments, the marks and the dimension warnings.
import type { Db } from '@launchwrighthq/db';
import { eq, type SQL, sql } from 'drizzle-orm';
import { resultRows } from '../drivers/stats/postgres-write.mts';
import { statsMarks, statsState } from '../schema/index.mts';
import type { StatSource } from './types.mts';

export type StateRow = typeof statsState.$inferSelect;
export type DimWarning = { dim: string; hour: string; values: number };
export type TriggerState = 'ok' | 'missing' | 'stale' | 'none';

export interface Mark {
  id: number;
  hour: Date;
  until: Date;
}

export async function readState(db: Db, key: string): Promise<StateRow | null> {
  const [row] = await db.select().from(statsState).where(eq(statsState.source, key));
  return row ?? null;
}

export async function fingerprintOf(source: StatSource): Promise<string | null> {
  return source.fingerprint === undefined ? null : source.fingerprint();
}

/** True when `state` counts `source` as it is now: the same kind, version and fingerprint. */
export function isCurrent(state: StateRow | null, source: StatSource, fingerprint: string | null): state is StateRow {
  return state !== null && state.kind === source.kind && state.version === source.version && state.fingerprint === fingerprint;
}

export async function writeState(db: Db, row: typeof statsState.$inferInsert): Promise<void> {
  const set: Partial<typeof row> = { ...row };
  delete set.source;
  await db.insert(statsState).values(row).onConflictDoUpdate({ target: statsState.source, set });
}

/** The start of the oldest open transaction of another backend of this database. Null with none. */
export async function oldestOpenStart(db: Db): Promise<Date | null> {
  const result = await db.execute(
    sql`select min(xact_start) as oldest from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and xact_start is not null`,
  );
  const oldest = resultRows<{ oldest: Date | string | null }>(result)[0]?.oldest ?? null;
  return oldest === null ? null : new Date(oldest);
}

/** Compares the comment of each trigger function of a declared rollup with `stats:<key>:<hash>`. */
export async function triggerStateOf(db: Db, source: StatSource): Promise<TriggerState> {
  const t = source.triggerSql(db);
  if (t === null) return 'none';
  const names = sql.join(
    t.functions.map((f) => sql`${f}::text`),
    sql`, `,
  );
  const result = await db.execute(
    sql`select proname::text as name, obj_description(oid, 'pg_proc') as comment from pg_proc where proname in (${names}) and pg_function_is_visible(oid)`,
  );
  const found = resultRows<{ name: string; comment: string | null }>(result);
  if (new Set(found.map((f) => f.name)).size < new Set(t.functions).size) return 'missing';
  return found.every((f) => f.comment === `stats:${source.key}:${t.hash}`) ? 'ok' : 'stale';
}

export async function readMarks(db: Db, key: string): Promise<Mark[]> {
  const rows = await db.select({ id: statsMarks.id, hour: statsMarks.hour, until: statsMarks.until }).from(statsMarks).where(eq(statsMarks.source, key));
  return rows.map((r) => ({ id: Number(r.id), hour: new Date(r.hour), until: new Date(r.until) }));
}

/**
 * Deletes the marks of `read` whose `until` has passed, by id, so a mark inserted after the read
 * stays. Deletes every mark of the source before `cut`.
 */
export async function dropMarks(db: Db, key: string, read: readonly Mark[], now: Date, cut: Date | null): Promise<void> {
  const done = read.filter((m) => m.until <= now).map((m) => m.id);
  if (done.length > 0) await db.execute(sql`delete from ${statsMarks} where ${statsMarks.id} = any(${`{${done.join(',')}}`}::bigint[])`);
  if (cut !== null) await db.execute(sql`delete from ${statsMarks} where ${statsMarks.source} = ${key} and ${statsMarks.hour} < ${cut}`);
}

/** The dims of `source` with more than `max` distinct values in one hour of the projection `rows`. */
export async function dimWarnings(db: Db, source: StatSource, rows: SQL, max: number): Promise<DimWarning[]> {
  if (source.dims.length === 0) return [];
  const counts = source.dims.map((_, i) => sql.raw(`count(distinct p.d${i + 1})::int`));
  const result = await db.execute(sql`select p.hour as hour, ${sql.join(
    counts.map((c, i) => sql`${c} as ${sql.raw(`v${i + 1}`)}`),
    sql`, `,
  )}
    from (${rows}) as p group by p.hour having ${sql.join(
      counts.map((c) => sql`${c} > ${max}`),
      sql` or `,
    )} order by p.hour`);
  return resultRows<Record<string, unknown>>(result).flatMap((r) => {
    const hour = new Date(r.hour as string | Date).toISOString();
    return source.dims.flatMap((dim, i) => {
      const values = Number(r[`v${i + 1}`]);
      return values > max ? [{ dim, hour, values }] : [];
    });
  });
}

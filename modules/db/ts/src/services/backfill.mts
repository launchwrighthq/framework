// Module data backfills: `lw upgrade` runs each `upgrades/<version>.mts` of a
// module once per database, and records it in table `db_upgrades` (key `upgrades` of module `db`).
import { sql } from 'drizzle-orm';
import type { Db } from './client.mts';
import { lockClass } from './lock-classes.mts';
import { resolveTableName, type TableMap } from './names.mts';

/** The advisory lock key that `runBackfill()` holds, so two runners never run one backfill twice. */
export const BACKFILL_LOCK = lockClass('db.backfill');

/** The table of the backfills that ran under the map of the Db (`db.tables`): default name `db_upgrades`. */
export function backfillsTable(map: TableMap = {}): string {
  return resolveTableName('db', 'upgrades', map);
}

async function ensureTable(db: Db, table: string): Promise<void> {
  await db.execute(sql`create table if not exists ${sql.identifier(table)} (name text primary key, applied_at timestamp with time zone not null default now())`);
}

/** The names of the backfills that ran on this database, sorted. */
export async function appliedBackfills(db: Db): Promise<string[]> {
  const table = backfillsTable(db.tables);
  await ensureTable(db, table);
  const result = await db.execute(sql`select name from ${sql.identifier(table)} order by name`);
  return (result as unknown as { rows: Array<{ name: string }> }).rows.map((r) => r.name);
}

/**
 * Runs `fn` once per database for backfill `name` (for example `auth@1.2.0`). `fn` gets the
 * transaction, and the record goes into the same transaction, so a failed backfill leaves no row
 * and no record, and the next run tries it again. Returns false when the backfill ran before.
 */
export async function runBackfill(db: Db, name: string, fn: (tx: Db) => Promise<void>): Promise<boolean> {
  const table = backfillsTable(db.tables);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${BACKFILL_LOCK})`);
    await ensureTable(tx, table);
    const done = await tx.execute(sql`select 1 from ${sql.identifier(table)} where name = ${name}`);
    if ((done as unknown as { rows: unknown[] }).rows.length > 0) return false;
    await fn(tx);
    await tx.execute(sql`insert into ${sql.identifier(table)} (name) values (${name})`);
    return true;
  });
}

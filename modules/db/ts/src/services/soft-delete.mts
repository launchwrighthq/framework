// The query helpers of a soft-delete table: hide, soft-delete, restore and purge rows.
import { and, isNotNull, isNull, lt, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { Db } from './client.mts';
import { DELETED_AT } from './soft-delete-schema.mts';
import { type AnyLwTable, isLwTable, metaOf, registeredTables } from './table.mts';

/** The rows that one purge statement deletes at most. */
export const PURGE_CHUNK = 1000;

/** True for a table from `table()` with `softDelete: true`, or an extension of one. */
export function isSoftDelete(t: PgTable): boolean {
  return isLwTable(t) && metaOf(t).softDelete;
}

/** The `deleted_at` column of a soft-delete table. Any other table throws `db.softDelete.table`. */
export function deletedAtOf(t: PgTable): PgColumn {
  if (!isSoftDelete(t)) {
    const name = isLwTable(t) ? `${metaOf(t).module}.${metaOf(t).key}` : 'a plain drizzle table';
    throw new LaunchwrightError('db.softDelete.table', `Table ${name} is not a soft-delete table. Define it with table(module, key, columns, { softDelete: true }).`, {
      context: { table: name },
    });
  }
  return (t as unknown as Record<string, PgColumn>)[DELETED_AT] as PgColumn;
}

/** One table of each soft-delete module and key in `tables` (default: every table of this process). */
export function softDeleteTables(tables: Iterable<AnyLwTable> = registeredTables()): AnyLwTable[] {
  const seen = new Map<string, AnyLwTable>();
  for (const t of tables) {
    const meta = metaOf(t);
    const id = `${meta.module}.${meta.key}`;
    if (meta.softDelete && !seen.has(id)) seen.set(id, t);
  }
  return [...seen.values()];
}

/** The filter `deleted_at IS NULL`: the rows that are not deleted. */
export function notDeleted(t: AnyLwTable): SQL {
  return isNull(deletedAtOf(t));
}

/**
 * The table itself, for a hand-written query that reads deleted rows too. It marks the intent, so
 * the soft delete guard passes the line.
 */
export function withDeleted<T extends AnyLwTable>(t: T): T {
  deletedAtOf(t);
  return t;
}

function q(db: Db) {
  return db as unknown as { update(t: PgTable): any; delete(t: PgTable): any; select(fields?: unknown): any };
}

/** Sets `deleted_at` on the rows that match `where` and are not deleted. Gives the changed rows. */
export async function softDelete<T extends AnyLwTable>(db: Db, t: T, where?: SQL, at: Date = systemClock.date()): Promise<T['$inferSelect'][]> {
  const column = deletedAtOf(t);
  return q(db)
    .update(t)
    .set({ [DELETED_AT]: at })
    .where(and(isNull(column), where))
    .returning();
}

/** Clears `deleted_at` on the deleted rows that match `where`. Gives the changed rows. */
export async function restore<T extends AnyLwTable>(db: Db, t: T, where?: SQL): Promise<T['$inferSelect'][]> {
  const column = deletedAtOf(t);
  return q(db)
    .update(t)
    .set({ [DELETED_AT]: null })
    .where(and(isNotNull(column), where))
    .returning();
}

/**
 * Hard-deletes the rows that were deleted before `before`, in statements of `PURGE_CHUNK` rows,
 * so no statement holds a long lock. Gives the count.
 */
export async function purgeSoftDeleted(db: Db, t: AnyLwTable, before: Date, chunk: number = PURGE_CHUNK): Promise<number> {
  const column = deletedAtOf(t);
  let total = 0;
  for (;;) {
    const batch = q(db)
      .select({ ctid: sql`ctid` })
      .from(t)
      .where(lt(column, before))
      .limit(chunk);
    const rows: unknown[] = await q(db)
      .delete(t)
      .where(sql`ctid in (${batch})`)
      .returning({ one: sql`1` });
    total += rows.length;
    if (rows.length < chunk) return total;
  }
}

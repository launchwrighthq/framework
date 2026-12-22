// Erasure on the table markers: export, wipe, soft-delete and restore the rows that match a filter.
// It works on SQL names, so a base table and its extensions erase as one physical table.
import { type SQL, sql } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import type { Db } from './client.mts';
import { defaultTableName } from './names.mts';
import { type PersonalWipe, personalOf, uniqueColumnNames, wipeOf } from './personal.mts';
import { DELETED_AT_NAME } from './soft-delete-schema.mts';
import { type AnyLwTable, isLwTable, metaOf, registeredTables } from './table.mts';
import { acrossTenants } from './tenant-context.mts';

export interface ErasableColumn {
  name: string;
  /** Set for a personal column: how erasure wipes it. */
  wipe?: PersonalWipe;
  /** Set for a foreign key column: the default name of the table and the column it references. */
  references?: { table: string; column: string };
}

/** The erasure facts of one physical table, merged from the base table and its extensions. */
export interface ErasableTable {
  module: string;
  key: string;
  /** The default physical name: the identity of the table. SQL names the table with `physicalName()`. */
  name: string;
  softDelete: boolean;
  columns: ErasableColumn[];
}

function referencesOf(t: PgTable): Map<string, { table: string; column: string }> {
  const out = new Map<string, { table: string; column: string }>();
  for (const fk of getTableConfig(t).foreignKeys) {
    const ref = fk.reference();
    if (ref.columns.length !== 1) continue;
    const target = ref.foreignTable as unknown;
    if (!isLwTable(target)) continue;
    const meta = metaOf(target);
    out.set((ref.columns[0] as { name: string }).name, { table: defaultTableName(meta.module, meta.key), column: (ref.foreignColumns[0] as { name: string }).name });
  }
  return out;
}

function columnsOf(t: AnyLwTable): ErasableColumn[] {
  const meta = metaOf(t);
  const where = `${meta.module}.${meta.key}`;
  const config = getTableConfig(t);
  const unique = uniqueColumnNames(t);
  const refs = referencesOf(t);
  const builders = new Map(Object.values(meta.columns).map((b) => [(b as unknown as { config: { name: string } }).config.name, b]));
  return config.columns.map((c) => {
    const marker = personalOf(builders.get(c.name));
    const ref = refs.get(c.name);
    return { name: c.name, ...(marker ? { wipe: wipeOf(c, marker, unique.has(c.name), where) } : {}), ...(ref ? { references: ref } : {}) };
  });
}

/**
 * The erasure facts of each physical table in `tables` (default: every table of this process),
 * sorted by name. The entries of one module and key merge, and their columns join by SQL name.
 */
export function erasableTables(tables: Iterable<AnyLwTable> = registeredTables()): ErasableTable[] {
  const byName = new Map<string, ErasableTable>();
  for (const t of tables) {
    const meta = metaOf(t);
    const name = defaultTableName(meta.module, meta.key);
    const entry = byName.get(name) ?? { module: meta.module, key: meta.key, name, softDelete: false, columns: [] };
    entry.softDelete ||= meta.softDelete;
    for (const c of columnsOf(t)) if (!entry.columns.some((x) => x.name === c.name)) entry.columns.push(c);
    byName.set(name, entry);
  }
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The value of a wiped column. A hash takes a random salt per row, so it is unique and links to nothing. */
function wipeValue(column: string, wipe: PersonalWipe): SQL {
  if (wipe === 'null') return sql`null`;
  if (wipe === 'json-null') return sql`'null'`;
  const id = sql.identifier(column);
  return sql`'erased:' || encode(sha256(convert_to(coalesce(${id}::text, '') || gen_random_uuid()::text, 'UTF8')), 'hex')`;
}

/** The name of `t` under the table map of `db`. */
function physicalName(db: Db, t: ErasableTable): string {
  return db.tableName(t.module, t.key);
}

function rowsOf(result: unknown): Record<string, unknown>[] {
  return (result as { rows: Record<string, unknown>[] }).rows;
}

/**
 * Runs `fn`, whose SQL names a table by its physical name, for a tenant table too. The callers find
 * the rows of one person, also in a job with no tenant, so `match` must hold the tenant.
 */
function onOnePerson<T>(fn: () => Promise<T>): Promise<T> {
  return acrossTenants('the match selects the rows of one person', fn);
}

/** Every row of `t` that `match` selects, deleted rows included. `match` holds the tenant of a tenant table. */
export async function exportRows(db: Db, t: ErasableTable, match: SQL): Promise<Record<string, unknown>[]> {
  return rowsOf(await onOnePerson(async () => db.execute(sql`select * from ${sql.identifier(physicalName(db, t))} where ${match}`)));
}

/**
 * Wipes the personal columns of the rows that `match` selects, and sets `deleted_at` to `at` on a
 * soft-delete table (a deleted row keeps its time). Gives the count of rows.
 */
export async function eraseRows(db: Db, t: ErasableTable, match: SQL, at: Date): Promise<number> {
  const sets = t.columns.filter((c) => c.wipe !== undefined).map((c) => sql`${sql.identifier(c.name)} = ${wipeValue(c.name, c.wipe as PersonalWipe)}`);
  if (t.softDelete) sets.push(sql`${sql.identifier(DELETED_AT_NAME)} = coalesce(${sql.identifier(DELETED_AT_NAME)}, ${at.toISOString()}::timestamptz)`);
  if (sets.length === 0) return 0;
  const update = sql`update ${sql.identifier(physicalName(db, t))} set ${sql.join(sets, sql`, `)} where ${match} returning 1`;
  return rowsOf(await onOnePerson(async () => db.execute(update))).length;
}

/** Clears `deleted_at` on the rows of a soft-delete table that `match` selects and that were deleted at `since` or later. */
export async function restoreRows(db: Db, t: ErasableTable, match: SQL, since: Date): Promise<number> {
  if (!t.softDelete) return 0;
  const column = sql.identifier(DELETED_AT_NAME);
  const update = sql`update ${sql.identifier(physicalName(db, t))} set ${column} = null where ${match} and ${column} >= ${since.toISOString()}::timestamptz returning 1`;
  return rowsOf(await onOnePerson(async () => db.execute(update))).length;
}

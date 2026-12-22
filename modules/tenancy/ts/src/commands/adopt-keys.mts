// The unique keys of a snapshot table, and the pairs of keys that differ by the tenant only.
import type { SnapshotForeignKey, SnapshotIndex, SnapshotTable, SnapshotUnique } from '@launchwrighthq/db';

export const TENANT_COLUMN = 'tenant_id';

/** Postgres keeps 63 bytes of a name. */
const NAME_BYTES = 63;

/** A unique key as Postgres holds it. A constraint and a primary key have an index of the same name. */
export interface TableKey {
  kind: 'primary' | 'constraint' | 'index';
  name: string;
  columns: string[];
  /** The index options, for kind `index`. */
  index?: SnapshotIndex;
  nullsNotDistinct?: true;
}

/** An old key and the key with the tenant that takes its place. */
export interface KeyChange {
  from: TableKey;
  to: TableKey;
}

/** `name` as Postgres stores it. */
export function storedName(name: string): string {
  return Buffer.from(name).subarray(0, NAME_BYTES).toString();
}

/** The name of an index: its own, else the name that Drizzle gives it. */
export function indexName(table: string, i: SnapshotIndex): string {
  return i.name ?? `${table}_${i.columns.join('_')}_index`;
}

/** The name of a unique constraint: its own, else the name that Drizzle gives it. */
function uniqueName(table: string, u: SnapshotUnique): string {
  return u.name ?? `${table}_${u.columns.join('_')}_unique`;
}

/** The name of a foreign key: its own, else the name that Drizzle gives it. */
export function foreignKeyName(table: string, fk: SnapshotForeignKey): string {
  return fk.name ?? `${table}_${fk.columns.join('_')}_${fk.table}_${fk.foreignColumns.join('_')}_fk`;
}

/** The primary key, the unique constraints and the unique indexes of `t`. */
export function uniqueKeys(t: SnapshotTable): TableKey[] {
  const out: TableKey[] = [];
  const single = t.columns.find((c) => c.primaryKey);
  if (single) out.push({ kind: 'primary', name: `${t.name}_pkey`, columns: [single.name] });
  if (t.primaryKey.length > 0) out.push({ kind: 'primary', name: t.primaryKeyName ?? `${t.name}_${t.primaryKey.join('_')}_pk`, columns: t.primaryKey });
  const uniques = [...t.columns.filter((c) => c.unique).map((c): SnapshotUnique => ({ name: null, columns: [c.name] })), ...t.uniques];
  for (const u of uniques) out.push({ kind: 'constraint', name: uniqueName(t.name, u), columns: u.columns, ...(u.nullsNotDistinct ? { nullsNotDistinct: true as const } : {}) });
  for (const i of t.indexes) if (i.unique) out.push({ kind: 'index', name: indexName(t.name, i), columns: i.columns, index: i });
  return out;
}

function signature(key: TableKey, columns: string[]): string {
  const { desc = [], nullsFirst = [], where = '' } = key.index ?? {};
  return JSON.stringify([key.kind, columns, desc, nullsFirst, where, key.nullsNotDistinct === true]);
}

/** The keys of `prev` that `cur` holds with the tenant in the first place, and no longer without it. */
export function keyChanges(prev: SnapshotTable, cur: SnapshotTable): KeyChange[] {
  const next = new Map(uniqueKeys(cur).map((k) => [signature(k, k.columns), k]));
  const out: KeyChange[] = [];
  for (const from of uniqueKeys(prev)) {
    if (next.has(signature(from, from.columns))) continue;
    const to = next.get(signature(from, [TENANT_COLUMN, ...from.columns.filter((c) => c !== TENANT_COLUMN)]));
    if (to) out.push({ from, to });
  }
  return out;
}

/** `t` with each key of `changes` in the form that `cur` declares. */
export function withKeys(t: SnapshotTable, cur: SnapshotTable, changes: KeyChange[]): SnapshotTable {
  const old = new Set(changes.map((c) => c.from.name));
  const added = new Set(changes.map((c) => c.to.name));
  const primary = changes.some((c) => c.from.kind === 'primary');
  const { primaryKeyName, ...rest } = t;
  const keyName = primary ? cur.primaryKeyName : primaryKeyName;
  return {
    ...rest,
    columns: t.columns.map((c) => ({
      ...c,
      unique: c.unique && !old.has(uniqueName(t.name, { name: null, columns: [c.name] })),
      primaryKey: c.primaryKey && !primary,
    })),
    primaryKey: primary ? cur.primaryKey : t.primaryKey,
    ...(keyName !== undefined ? { primaryKeyName: keyName } : {}),
    uniques: [...t.uniques.filter((u) => !old.has(uniqueName(t.name, u))), ...cur.uniques.filter((u) => added.has(uniqueName(cur.name, u)))],
    indexes: [...t.indexes.filter((i) => !(i.unique && old.has(indexName(t.name, i)))), ...cur.indexes.filter((i) => i.unique && added.has(indexName(cur.name, i)))],
  };
}

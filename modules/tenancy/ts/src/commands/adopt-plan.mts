// The plan of `lw tenant adopt`: the tables that become tenant tables between two snapshots, what
// a person must change first, and the snapshot after the conversion.
import type { Snapshot, SnapshotColumn, SnapshotForeignKey, SnapshotIndex, SnapshotTable } from '@launchwrighthq/db';
import { foreignKeyName, indexName, type KeyChange, keyChanges, TENANT_COLUMN, withKeys } from './adopt-keys.mts';

/** One table that becomes a tenant table. */
export interface TableChange {
  table: string;
  /** The new tenant column. Absent: the table has the column, and only its keys change. */
  column?: SnapshotColumn;
  keys: KeyChange[];
  /** The new plain indexes that hold the tenant. */
  indexes: SnapshotIndex[];
}

/** A foreign key to an old key that the declarations no longer hold. */
export interface DroppedForeignKey {
  table: string;
  name: string;
}

export interface AdoptPlan {
  tables: TableChange[];
  foreignKeys: DroppedForeignKey[];
  /** What a person must change first. With one entry, the command writes nothing. */
  manual: string[];
  /** The previous snapshot with the conversion applied, and no other change. */
  after: Snapshot;
}

const identity = (t: SnapshotTable): string => `${t.module}\u0000${t.key}`;
const tenantColumn = (t: SnapshotTable): SnapshotColumn | undefined => t.columns.find((c) => c.name === TENANT_COLUMN);
const sameColumns = (a: string[], b: string[]): boolean => a.length === b.length && a.every((c) => b.includes(c));

/** The change of one table, or undefined when its tenant part stays. */
function tableChange(prev: SnapshotTable, cur: SnapshotTable): TableChange | undefined {
  const column = tenantColumn(cur);
  if (!column?.notNull) return undefined;
  const added = tenantColumn(prev) === undefined;
  const keys = keyChanges(prev, cur);
  if (!added && keys.length === 0) return undefined;
  const before = new Set(prev.indexes.map((i) => indexName(prev.name, i)));
  const known = new Set([TENANT_COLUMN, ...prev.columns.map((c) => c.name)]);
  const indexes = cur.indexes.filter((i) => !i.unique && i.columns.includes(TENANT_COLUMN) && i.columns.every((c) => known.has(c)) && !before.has(indexName(cur.name, i)));
  return { table: cur.name, ...(added ? { column } : {}), keys, indexes };
}

/** What a person must do before the conversion of `prev` into `cur`. */
function tableBlockers(prev: SnapshotTable, cur: SnapshotTable): string[] {
  const out: string[] = [];
  if (prev.name !== cur.name) out.push(`table ${prev.name} also gets the new name ${cur.name}: write the rename first with lw db diff, without the tenant option`);
  if (tenantColumn(prev)?.notNull === false) out.push(`table ${prev.name} has a nullable ${TENANT_COLUMN}: fill the empty rows and set NOT NULL in a migration of your own first (lw db create)`);
  return out;
}

interface Reference {
  table: SnapshotTable;
  fk: SnapshotForeignKey;
}

/** The foreign keys of `tables` that point at an old key of `change`. */
function references(tables: SnapshotTable[], change: TableChange): Reference[] {
  const targets = (fk: SnapshotForeignKey): boolean => fk.table === change.table && change.keys.some((k) => sameColumns(k.from.columns, fk.foreignColumns));
  return tables.flatMap((table) => table.foreignKeys.filter(targets).map((fk) => ({ table, fk })));
}

function referenceMessage({ table, fk }: Reference): string {
  const own = fk.columns.join(', ');
  return `foreign key ${foreignKeyName(table.name, fk)} of table ${table.name} points at the unique key (${fk.foreignColumns.join(', ')}) of table ${fk.table}, which gets ${TENANT_COLUMN}: declare it on (${TENANT_COLUMN}, ${own}), or keep the key global with acrossTenants()`;
}

/** The plan that turns the tables of `prev` into the tenant tables that `cur` declares. */
export function planAdopt(prev: Snapshot, cur: Snapshot): AdoptPlan {
  const current = new Map(cur.tables.map((t) => [identity(t), t]));
  const manual: string[] = [];
  const changes = new Map<SnapshotTable, { change: TableChange; next: SnapshotTable }>();
  for (const t of prev.tables) {
    const next = current.get(identity(t));
    const change = next && tableChange(t, next);
    if (!next || !change) continue;
    manual.push(...tableBlockers(t, next));
    changes.set(t, { change, next });
  }
  const tables = [...changes.values()].map((c) => c.change);
  const dropped = new Map<SnapshotForeignKey, DroppedForeignKey>();
  for (const change of tables) {
    manual.push(...references(cur.tables, change).map(referenceMessage));
    for (const { table, fk } of references(prev.tables, change)) dropped.set(fk, { table: table.name, name: foreignKeyName(table.name, fk) });
  }
  const after = prev.tables.map((t): SnapshotTable => {
    const kept = { ...t, foreignKeys: t.foreignKeys.filter((fk) => !dropped.has(fk)) };
    const found = changes.get(t);
    if (!found) return kept;
    const { change, next } = found;
    const keyed = withKeys(kept, next, change.keys);
    return { ...keyed, tenantScoped: true, columns: [...keyed.columns, ...(change.column ? [change.column] : [])], indexes: [...keyed.indexes, ...change.indexes] };
  });
  return { tables, foreignKeys: [...dropped.values()], manual, after: { ...prev, tables: after } };
}

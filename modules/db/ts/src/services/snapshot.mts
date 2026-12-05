// The merged schema snapshot (contract `db`) and the code made from it.
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getTableColumns, getTableName, is, SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  customType,
  foreignKey,
  getTableConfig,
  index,
  type PgColumn,
  PgDialect,
  PgTable,
  type PgTableExtraConfigValue,
  pgTable,
  primaryKey,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { LaunchwrightError, messageOf, resolveImport } from '@launchwrighthq/kernel';
import { RUNTIME_DEFAULTS } from './columns.mts';
import { addEnum, enumOf } from './enums.mts';
import { type JsonNull, jsonNullOf, type RuntimeDefault, runtimeDefaultOf } from './runtime.mts';
import { defaultTableName, resolveTableName, type TableMap, tableIdentifier } from './names.mts';
import { type PersonalWipe, personalOf, uniqueColumnNames, wipeOf } from './personal.mts';
import { normalizeSql } from './sql-text.mts';
import { type AnyLwTable, isLwTable, metaOf } from './table.mts';

export const SNAPSHOT_VERSION = 1;

export interface SnapshotColumn {
  /** The property name in TS, for example `tenantId`. */
  key: string;
  /** The column name in SQL, for example `tenant_id`. */
  name: string;
  /** The SQL type, lower case, for example `uuid` or `timestamp with time zone`. */
  type: string;
  notNull: boolean;
  /** True for a one-column primary key. */
  primaryKey: boolean;
  /** True for a one-column unique constraint. */
  unique: boolean;
  /** The SQL default expression, for example `now()` or `'en'`. Null when there is none. */
  default: string | null;
  /** The default that the writer computes at insert time. Absent: none. */
  runtimeDefault?: RuntimeDefault;
  /** A JSON column: what a Python `None` writes. Absent: `json`, the JSON `null`. */
  nullAs?: JsonNull;
  /** A column marked `.personal()`: how erasure wipes it. Absent: no personal data. */
  personal?: PersonalWipe;
}

export interface SnapshotIndex {
  /** Null: Drizzle names it `<table>_<columns>_index`. */
  name: string | null;
  columns: string[];
  unique: boolean;
  /** The columns in descending order. Absent: every column is ascending. */
  desc?: string[];
  /** The columns with NULLS FIRST. Absent: NULLS LAST for every column (the drizzle default). */
  nullsFirst?: string[];
  /** The condition of a partial index, as SQL text with bare column names. Absent: a full index. */
  where?: string;
}

export interface SnapshotUnique {
  /** Null: Drizzle names it `<table>_<columns>_unique`. */
  name: string | null;
  columns: string[];
}

export interface SnapshotForeignKey {
  /** Absent: Drizzle names it `<table>_<columns>_<foreign table>_<foreign columns>_fk`. */
  name?: string;
  columns: string[];
  /** The physical name of the referenced table. */
  table: string;
  foreignColumns: string[];
  onDelete: string | null;
  onUpdate: string | null;
}

export interface SnapshotTable {
  module: string;
  key: string;
  /** `<module>_<key>`: stable when the table map renames the table. Generated code uses it as the variable name. */
  identifier: string;
  /** The physical name from the table map. */
  name: string;
  tenantScoped: boolean;
  /** True for a table with `softDelete: true`. Absent: false. */
  softDelete?: true;
  columns: SnapshotColumn[];
  /** The columns of a composite primary key. Empty when the key is one column, or when there is none. */
  primaryKey: string[];
  /** The name of the composite primary key. Absent: Drizzle names it `<table>_<columns>_pk`. */
  primaryKeyName?: string;
  indexes: SnapshotIndex[];
  uniques: SnapshotUnique[];
  foreignKeys: SnapshotForeignKey[];
  /** The check constraints, sorted by name. Absent: the table has none. */
  checks?: SnapshotCheck[];
}

export interface SnapshotCheck {
  name: string;
  /** The condition as SQL text with bare column names and collapsed whitespace (`normalizeSql`). */
  expression: string;
}

export interface Snapshot {
  version: typeof SNAPSHOT_VERSION;
  dialect: 'postgresql';
  /** Sorted by identifier. */
  tables: SnapshotTable[];
  /** Each enum type that a `col.enum` column names, with its values in order. Absent: none. */
  enums?: Record<string, string[]>;
}

function unsupported(table: string, what: string): LaunchwrightError {
  return new LaunchwrightError('db.schema.unsupported', `Table ${table} uses ${what}, which the merged schema does not carry. Write it in a migration by hand.`, {
    context: { table, what },
  });
}

const dialect = new PgDialect();

function quote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** The SQL text of a column default. */
function defaultSql(column: PgColumn, table: string): string | null {
  const value: unknown = column.default;
  if (value === undefined) return null;
  if (is(value, SQL)) return dialect.sqlToQuery(value.inlineParams()).sql;
  if (value === null) return 'null';
  const type = column.getSQLType().toLowerCase();
  if (type === 'json' || type === 'jsonb') return `${quote(JSON.stringify(value))}::${type}`;
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return quote(value.toISOString());
  throw unsupported(table, `a default of type ${typeof value} on column ${column.name}`);
}

interface IndexedColumnLike {
  name?: string;
  indexConfig?: { order?: string; nulls?: string; opClass?: string };
}

/** The snapshot entry of one index: plain columns, optional DESC columns and an optional WHERE. */
function snapshotIndex(i: ReturnType<typeof getTableConfig>['indexes'][number], table: string): SnapshotIndex {
  if (i.config.concurrently || i.config.method !== 'btree') throw unsupported(table, 'a concurrent or non-btree index');
  const columns: string[] = [];
  const desc: string[] = [];
  const nullsFirst: string[] = [];
  for (const c of i.config.columns as Array<IndexedColumnLike | SQL | undefined>) {
    if (c === undefined || is(c, SQL) || !c.name) throw unsupported(table, 'an index on an expression');
    const order = c.indexConfig?.order ?? 'asc';
    const nulls = c.indexConfig?.nulls ?? 'last';
    if (c.indexConfig?.opClass) throw unsupported(table, `an operator class on index column ${c.name}`);
    columns.push(c.name);
    if (order === 'desc') desc.push(c.name);
    if (nulls === 'first') nullsFirst.push(c.name);
  }
  return {
    name: i.config.name ?? null,
    columns,
    unique: i.config.unique,
    ...(desc.length > 0 ? { desc } : {}),
    ...(nullsFirst.length > 0 ? { nullsFirst } : {}),
    // `indexes` renders a column as its bare name, as Postgres stores the condition of an index.
    ...(i.config.where ? { where: dialect.sqlToQuery(i.config.where.inlineParams(), 'indexes').sql } : {}),
  };
}

const byName = <T extends { name: string }>(a: T, b: T): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The check constraints of a table, sorted by name. Two checks with one name throw `db.schema.check`. */
function snapshotChecks(checks: ReturnType<typeof getTableConfig>['checks'], table: string): SnapshotCheck[] {
  const out = checks.map((c) => ({ name: c.name, expression: normalizeSql(dialect.sqlToQuery(c.value.inlineParams(), 'indexes').sql) })).sort(byName);
  const twice = out.find((c, i) => out[i + 1]?.name === c.name);
  if (twice) {
    throw new LaunchwrightError('db.schema.check', `Table ${table} has two check constraints named "${twice.name}". Give each one its own name.`, {
      context: { table, check: twice.name },
    });
  }
  return out;
}

/**
 * The snapshot entry of one table. `map` gives the physical names. A Drizzle table keeps its default
 * name, so a constraint or index name that starts with `<default name>_` (a name from `tableName()`,
 * a default unique name) takes the physical name in its place.
 */
function snapshotTable(t: AnyLwTable, map: TableMap): SnapshotTable {
  const entry = snapshotTableUnderMap(t, map);
  const meta = metaOf(t);
  return renamePrefix(entry, `${defaultTableName(meta.module, meta.key)}_`, `${entry.name}_`);
}

function renamePrefix(entry: SnapshotTable, from: string, to: string): SnapshotTable {
  if (from === to) return entry;
  const rename = <N extends string | null>(n: N): N => (n !== null && n.startsWith(from) ? `${to}${n.slice(from.length)}` : n) as N;
  return {
    ...entry,
    ...(entry.primaryKeyName !== undefined ? { primaryKeyName: rename(entry.primaryKeyName) } : {}),
    indexes: entry.indexes.map((i) => ({ ...i, name: rename(i.name) })),
    uniques: entry.uniques.map((u) => ({ ...u, name: rename(u.name) })),
    foreignKeys: entry.foreignKeys.map((f) => (f.name === undefined ? f : { ...f, name: rename(f.name) })),
    ...(entry.checks !== undefined ? { checks: entry.checks.map((c) => ({ ...c, name: rename(c.name) })).sort(byName) } : {}),
  };
}

function snapshotTableUnderMap(t: AnyLwTable, map: TableMap): SnapshotTable {
  const meta = metaOf(t);
  const name = resolveTableName(meta.module, meta.key, map);
  const where = `${meta.module}.${meta.key}`;
  const config = getTableConfig(t as unknown as PgTable);
  if (config.policies.length > 0 || config.enableRLS) throw unsupported(where, 'row level security');
  const keys = new Map(Object.entries(getTableColumns(t as unknown as PgTable)).map(([k, c]) => [c as PgColumn, k]));
  const unique = uniqueColumnNames(t as unknown as PgTable);
  const columns = config.columns.map((c): SnapshotColumn => {
    const key = keys.get(c) ?? c.name;
    const runtimeDefault = runtimeDefaultOf(c, RUNTIME_DEFAULTS);
    const nullAs = jsonNullOf(meta.columns[key]);
    const marker = personalOf(meta.columns[key]);
    return {
      key,
      name: c.name,
      type: c.getSQLType().toLowerCase(),
      notNull: c.notNull,
      primaryKey: c.primary,
      unique: c.isUnique,
      default: defaultSql(c, where),
      ...(runtimeDefault !== undefined ? { runtimeDefault } : {}),
      ...(nullAs !== undefined ? { nullAs } : {}),
      ...(marker !== undefined ? { personal: wipeOf(c, marker, unique.has(c.name), where) } : {}),
    };
  });
  for (const c of config.columns) {
    if (c.generated !== undefined) throw unsupported(where, `a generated column (${c.name})`);
  }
  const indexes = config.indexes.map((i) => snapshotIndex(i, where));
  const foreignKeys = config.foreignKeys.map((fk): SnapshotForeignKey => {
    const ref = fk.reference();
    const target = ref.foreignTable as unknown;
    const targetName = isLwTable(target) ? resolveTableName(metaOf(target).module, metaOf(target).key, map) : getTableName(ref.foreignTable);
    return {
      ...(ref.name ? { name: ref.name } : {}),
      columns: ref.columns.map((c) => c.name),
      table: targetName,
      foreignColumns: ref.foreignColumns.map((c) => c.name),
      onDelete: fk.onDelete ?? null,
      onUpdate: fk.onUpdate ?? null,
    };
  });
  const checks = snapshotChecks(config.checks, where);
  const pk = config.primaryKeys[0];
  return {
    module: meta.module,
    key: meta.key,
    identifier: tableIdentifier(meta.module, meta.key),
    name,
    tenantScoped: columns.some((c) => c.name === 'tenant_id'),
    ...(meta.softDelete ? { softDelete: true as const } : {}),
    columns,
    primaryKey: pk?.columns.map((c) => c.name) ?? [],
    ...(pk?.name ? { primaryKeyName: pk.name } : {}),
    indexes,
    uniques: config.uniqueConstraints.map((u) => ({ name: u.name ?? null, columns: u.columns.map((c) => c.name) })),
    foreignKeys,
    ...(checks.length > 0 ? { checks } : {}),
  };
}

function unionBy<T>(items: T[], next: T[]): T[] {
  const seen = new Set(items.map((i) => JSON.stringify(i)));
  return [...items, ...next.filter((i) => !seen.has(JSON.stringify(i)))];
}

/** Merges two entries of one physical table: a base table and its extension. */
function mergeEntries(a: SnapshotTable, b: SnapshotTable): SnapshotTable {
  const columns = [...a.columns];
  for (const column of b.columns) {
    const same = columns.find((c) => c.key === column.key || c.name === column.name);
    if (!same) {
      columns.push(column);
    } else if (JSON.stringify(same) !== JSON.stringify(column)) {
      throw new LaunchwrightError('db.schema.conflict', `Two definitions of ${a.module}.${a.key} disagree on column "${column.key}". Each column must have one definition.`, {
        context: { module: a.module, key: a.key, column: column.key },
      });
    }
  }
  const checks = [...(a.checks ?? [])];
  for (const c of b.checks ?? []) {
    const same = checks.find((x) => x.name === c.name);
    if (!same) checks.push(c);
    else if (same.expression !== c.expression) {
      throw new LaunchwrightError('db.schema.conflict', `Two definitions of ${a.module}.${a.key} disagree on check constraint "${c.name}". Each check must have one definition.`, {
        context: { module: a.module, key: a.key, check: c.name },
      });
    }
  }
  return {
    ...a,
    tenantScoped: a.tenantScoped || b.tenantScoped,
    ...(a.softDelete || b.softDelete ? { softDelete: true as const } : {}),
    columns,
    indexes: unionBy(a.indexes, b.indexes),
    uniques: unionBy(a.uniques, b.uniques),
    foreignKeys: unionBy(a.foreignKeys, b.foreignKeys),
    ...(checks.length > 0 ? { checks: checks.sort(byName) } : {}),
  };
}

/**
 * Builds the snapshot of a set of tables. A base table and its extensions merge into one entry.
 * Names come from `map` (default: the empty map, so every table keeps its default name).
 */
export function buildSnapshot(tables: Iterable<AnyLwTable>, map: TableMap = {}): Snapshot {
  const byIdentity = new Map<string, SnapshotTable>();
  const enums = new Map<string, string[]>();
  for (const t of tables) {
    const meta = metaOf(t);
    for (const [key, builder] of Object.entries(meta.columns)) {
      const found = enumOf(builder);
      if (found) addEnum(enums, found, `column ${key} of ${meta.module}.${meta.key}`);
    }
    const entry = snapshotTable(t, map);
    const id = `${entry.module}\u0000${entry.key}`;
    const prev = byIdentity.get(id);
    byIdentity.set(id, prev ? mergeEntries(prev, entry) : entry);
  }
  const list = [...byIdentity.values()].sort((a, b) => (a.identifier < b.identifier ? -1 : a.identifier > b.identifier ? 1 : 0));
  const names = new Map<string, SnapshotTable>();
  for (const t of list) {
    const other = names.get(t.name);
    if (other) {
      throw new LaunchwrightError('db.table.duplicate', `Tables ${other.module}.${other.key} and ${t.module}.${t.key} both have the name "${t.name}". Rename one in the table map.`, {
        context: { name: t.name },
      });
    }
    names.set(t.name, t);
  }
  const sorted = [...enums].sort(([a], [b]) => (a < b ? -1 : 1));
  return { version: SNAPSHOT_VERSION, dialect: 'postgresql', tables: list, ...(sorted.length > 0 ? { enums: Object.fromEntries(sorted) } : {}) };
}

/** Collects the tables that a module namespace exports. A plain drizzle table throws `db.schema.plain-table`. */
export function tablesOf(namespace: Record<string, unknown>, source: string): AnyLwTable[] {
  const out: AnyLwTable[] = [];
  for (const [name, value] of Object.entries(namespace)) {
    if (isLwTable(value)) out.push(value);
    else if (is(value, PgTable)) {
      throw new LaunchwrightError('db.schema.plain-table', `Export "${name}" of ${source} is a plain drizzle table. Define it with table() from @launchwrighthq/db.`, {
        context: { source, export: name },
      });
    }
  }
  return out;
}

const custom = (type: string) => customType<{ data: unknown; driverData: unknown }>({ dataType: () => type });

/**
 * Builds drizzle tables from a snapshot, keyed by identifier. Every column has a custom type with
 * the exact SQL type, so drizzle-kit sees the same schema as the source tables.
 */
export function tablesFromSnapshot(snapshot: Snapshot): Record<string, PgTable> {
  const byName = new Map<string, Record<string, PgColumn>>();
  const out: Record<string, PgTable> = {};
  for (const t of snapshot.tables) {
    const columns = Object.fromEntries(
      t.columns.map((c) => {
        let b = custom(c.type)(c.name) as any;
        if (c.primaryKey) b = b.primaryKey();
        else if (c.notNull) b = b.notNull();
        if (c.unique) b = b.unique();
        if (c.default !== null) b = b.default(sql.raw(c.default));
        return [c.key, b];
      }),
    );
    const byColumn = (self: Record<string, PgColumn>, name: string): PgColumn => {
      const key = t.columns.find((c) => c.name === name)?.key ?? name;
      return self[key] as PgColumn;
    };
    const table = pgTable(t.name, columns, (self: Record<string, any>) => {
      const extra: PgTableExtraConfigValue[] = [];
      for (const i of t.indexes) {
        const make = i.unique ? uniqueIndex : index;
        const desc = new Set(i.desc ?? []);
        const nullsFirst = new Set(i.nullsFirst ?? []);
        const [first, ...rest] = i.columns.map((c) => {
          type Ordered = PgColumn & { desc(): Ordered; nullsFirst(): Ordered };
          let column = byColumn(self, c) as Ordered;
          if (desc.has(c)) column = column.desc();
          if (nullsFirst.has(c)) column = column.nullsFirst();
          return column;
        });
        const built = (i.name ? make(i.name) : make()).on(first as PgColumn, ...(rest as PgColumn[]));
        extra.push(i.where !== undefined ? built.where(sql.raw(i.where)) : built);
      }
      for (const u of t.uniques) {
        const cols = u.columns.map((c) => byColumn(self, c)) as [PgColumn, ...PgColumn[]];
        extra.push((u.name ? unique(u.name) : unique()).on(...cols));
      }
      if (t.primaryKey.length > 0) {
        const columns = t.primaryKey.map((c) => byColumn(self, c)) as [AnyPgColumn, ...AnyPgColumn[]];
        extra.push(primaryKey(t.primaryKeyName ? { name: t.primaryKeyName, columns } : { columns }));
      }
      for (const c of t.checks ?? []) extra.push(check(c.name, sql.raw(c.expression)));
      for (const fk of t.foreignKeys) {
        const target = byName.get(fk.table);
        if (!target) {
          throw new LaunchwrightError('db.schema.reference', `Table ${t.name} references table ${fk.table}, which is not in the merged schema. Add its module to the schema sources.`, {
            context: { table: t.name, references: fk.table },
          });
        }
        let builder = foreignKey({
          ...(fk.name ? { name: fk.name } : {}),
          columns: fk.columns.map((c) => byColumn(self, c)) as [AnyPgColumn, ...AnyPgColumn[]],
          foreignColumns: fk.foreignColumns.map((c) => target[c] as AnyPgColumn) as [AnyPgColumn, ...AnyPgColumn[]],
        });
        if (fk.onDelete) builder = builder.onDelete(fk.onDelete as 'cascade');
        if (fk.onUpdate) builder = builder.onUpdate(fk.onUpdate as 'cascade');
        extra.push(builder);
      }
      return extra;
    });
    const sqlColumns: Record<string, PgColumn> = {};
    for (const c of t.columns) sqlColumns[c.name] = (table as unknown as Record<string, PgColumn>)[c.key] as PgColumn;
    byName.set(t.name, sqlColumns);
    out[t.identifier] = table;
  }
  return out;
}

function lit(value: string): string {
  return JSON.stringify(value);
}

/** The TS source of `schema.gen.mts`: one drizzle table per physical table, for drizzle-kit and other tools. */
export function renderSchemaTs(snapshot: Snapshot): string {
  const lines = [
    '// Generated by `lw db schema` from the merged module, extension and product tables. Do not edit.',
    "import { sql } from 'drizzle-orm';",
    "import { type AnyPgColumn, check, customType, foreignKey, index, pgTable, primaryKey, unique, uniqueIndex } from 'drizzle-orm/pg-core';",
    '',
    'const type = (name: string) => customType<{ data: unknown; driverData: unknown }>({ dataType: () => name });',
    '',
  ];
  const ident = new Map(snapshot.tables.map((t) => [t.name, t.identifier]));
  for (const t of snapshot.tables) {
    const keyOf = (name: string): string => t.columns.find((c) => c.name === name)?.key ?? name;
    const cols = (names: string[], desc: string[] = [], nullsFirst: string[] = []): string =>
      names.map((n) => `t.${keyOf(n)}${desc.includes(n) ? '.desc()' : ''}${nullsFirst.includes(n) ? '.nullsFirst()' : ''}`).join(', ');
    lines.push(`export const ${t.identifier} = pgTable(${lit(t.name)}, {`);
    for (const c of t.columns) {
      let b = `type(${lit(c.type)})(${lit(c.name)})`;
      if (c.primaryKey) b += '.primaryKey()';
      else if (c.notNull) b += '.notNull()';
      if (c.unique) b += '.unique()';
      if (c.default !== null) b += `.default(sql.raw(${lit(c.default)}))`;
      lines.push(`  ${c.key}: ${b},`);
    }
    const extra: string[] = [];
    for (const i of t.indexes) {
      const where = i.where !== undefined ? `.where(sql.raw(${lit(i.where)}))` : '';
      extra.push(`${i.unique ? 'uniqueIndex' : 'index'}(${i.name ? lit(i.name) : ''}).on(${cols(i.columns, i.desc, i.nullsFirst)})${where}`);
    }
    for (const u of t.uniques) extra.push(`unique(${u.name ? lit(u.name) : ''}).on(${cols(u.columns)})`);
    if (t.primaryKey.length > 0) extra.push(`primaryKey({ ${t.primaryKeyName ? `name: ${lit(t.primaryKeyName)}, ` : ''}columns: [${cols(t.primaryKey)}] })`);
    for (const fk of t.foreignKeys) {
      const target = ident.get(fk.table) ?? fk.table;
      const targetTable = snapshot.tables.find((x) => x.name === fk.table);
      const fcols = fk.foreignColumns.map((n) => `(${target} as any).${targetTable?.columns.find((c) => c.name === n)?.key ?? n} as AnyPgColumn`).join(', ');
      let f = `foreignKey({ ${fk.name ? `name: ${lit(fk.name)}, ` : ''}columns: [${cols(fk.columns)}], foreignColumns: [${fcols}] })`;
      if (fk.onDelete) f += `.onDelete(${lit(fk.onDelete)})`;
      if (fk.onUpdate) f += `.onUpdate(${lit(fk.onUpdate)})`;
      extra.push(f);
    }
    for (const c of t.checks ?? []) extra.push(`check(${lit(c.name)}, sql.raw(${lit(c.expression)}))`);
    lines.push(extra.length > 0 ? `}, (t) => [\n  ${extra.join(',\n  ')},\n]);` : '});', '');
  }
  return `${lines.join('\n')}`;
}

export interface MergeOptions {
  /** The folder that relative sources and the default outputs resolve against. Default: the process folder. */
  cwd?: string;
  /** The generated TS file. Default: `packages/db/.lw/schema.gen.mts`. */
  out?: string;
  /** The snapshot file. Default: `contracts/db/snapshot.json`. */
  snapshot?: string;
  /** The table map. Default: the empty map. */
  tables?: TableMap;
}

/** The `.mts` files of `dir`, sorted by name. A missing folder gives none. */
export async function mtsFiles(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('db.schema.sources', `Cannot read ${dir}.`, { cause });
  }
  return names
    .filter((n) => n.endsWith('.mts'))
    .sort()
    .map((n) => join(dir, n));
}

/** Imports one schema source: a file path relative to `cwd`, or a package specifier. */
export async function importSource(source: string, cwd: string): Promise<Record<string, unknown>> {
  const local = source.startsWith('.') || isAbsolute(source);
  const url = local ? pathToFileURL(resolve(cwd, source)).href : pathToFileURL(resolveImport(source, cwd)).href;
  try {
    return (await import(url)) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('db.schema.import', `Cannot import schema source ${source}: ${messageOf(cause)}`, {
      cause,
      context: { source },
    });
  }
}

/** Imports each source (a file path or a package specifier such as `@launchwrighthq/auth/schema`) and builds the snapshot. */
export async function collectSnapshot(sources: string[], opts: Pick<MergeOptions, 'cwd' | 'tables'> = {}): Promise<Snapshot> {
  const cwd = opts.cwd ?? process.cwd();
  const tables: AnyLwTable[] = [];
  for (const source of sources) tables.push(...tablesOf(await importSource(source, cwd), source));
  return buildSnapshot(tables, opts.tables ?? {});
}

/** The snapshot file that `lw db schema` writes, relative to the project folder. */
export const SNAPSHOT_FILE = 'contracts/db/snapshot.json';

/** Writes a file and its folder. */
export async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** Writes `schema.gen.mts` and `snapshot.json` for a snapshot, and returns the path of the TS file. */
export async function writeSchema(snapshot: Snapshot, opts: Omit<MergeOptions, 'tables'> = {}): Promise<string> {
  const cwd = opts.cwd ?? process.cwd();
  const out = resolve(cwd, opts.out ?? 'packages/db/.lw/schema.gen.mts');
  await writeText(out, renderSchemaTs(snapshot));
  await writeText(resolve(cwd, opts.snapshot ?? SNAPSHOT_FILE), `${JSON.stringify(snapshot, null, 2)}\n`);
  return out;
}

/**
 * `lw db schema`: merges module tables, extensions and product tables, with
 * the physical names from the table map. Writes `packages/db/.lw/schema.gen.mts` and
 * `contracts/db/snapshot.json`, and returns the path of the TS file.
 */
export async function mergeSchema(sources: string[], opts: MergeOptions = {}): Promise<string> {
  return writeSchema(await collectSnapshot(sources, opts), opts);
}

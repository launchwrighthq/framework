// `table()` and `extend()`.
import type { BuildColumns } from 'drizzle-orm';
import { index, type PgColumnBuilderBase, type PgTable, type PgTableExtraConfigValue, type PgTableWithColumns, pgTable } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { LW_TABLE, resolveTableName, sqlCase, type TableIdentity } from './names.mts';
import { type DeletedAtColumn, markColumnUniques, partialUniques, softDeleteColumns } from './soft-delete-schema.mts';

/** The columns of a table: drizzle pg-core builders, usually from `col`. */
export type ColumnMap = Record<string, PgColumnBuilderBase>;

/** One item of the extra table config: an index, a constraint or a check. */
export type ExtraItem = PgTableExtraConfigValue;

/** Extra table config: indexes and constraints, built from the columns. */
export type ExtraConfig = (columns: Record<string, any>) => ExtraItem[];

export interface LwTableMeta<C extends ColumnMap = ColumnMap> extends TableIdentity {
  /** The builders of every column, base and extension columns together. */
  readonly columns: C;
  readonly extra: ExtraConfig | undefined;
  /** For a table from `extend()`: the table it extends. */
  readonly base: AnyLwTable | undefined;
  /** True: the table has `deleted_at`, and each unique index skips the deleted rows. */
  readonly softDelete: boolean;
}

/** The fourth argument of `table()`: the extra config, and soft delete. */
export interface TableOptions {
  extra?: ExtraConfig;
  /**
   * Adds a nullable `deleted_at` column (key `deletedAt`). Each unique index and unique
   * constraint becomes a unique index with `WHERE deleted_at IS NULL`, so a deleted email can
   * sign up again.
   */
  softDelete?: boolean;
}

/** A drizzle table that `table()` or `extend()` made. It keeps its default name; a Db renames it under its table map. */
export type LwTable<C extends ColumnMap = ColumnMap> = PgTableWithColumns<{
  name: string;
  schema: undefined;
  columns: BuildColumns<string, C, 'pg'>;
  dialect: 'pg';
}> & { readonly [LW_TABLE]: LwTableMeta<C> };

/** Any table from `table()` or `extend()`, whatever its columns. */
export type AnyLwTable = PgTable & { readonly [LW_TABLE]: LwTableMeta<any> };

/** The column builders of a table from `table()` or `extend()`. */
export type ColumnsOf<T extends AnyLwTable> = T[typeof LW_TABLE]['columns'];

interface BuilderConfig {
  name: string;
  keyAsName: boolean;
  notNull: boolean;
  default: unknown;
  primaryKey: boolean;
  generated: unknown;
}

function configOf(builder: PgColumnBuilderBase): BuilderConfig {
  return (builder as unknown as { config: BuilderConfig }).config;
}

/** The SQL name of a column key: `tenantId` is `tenant_id`. */
export const columnName = sqlCase;

/** Gives each unnamed builder the snake_case form of its key, and returns the SQL names. */
function nameColumns(columns: ColumnMap): Map<string, string> {
  const names = new Map<string, string>();
  for (const [key, builder] of Object.entries(columns)) {
    const config = configOf(builder);
    if (config.name === '') {
      config.name = columnName(key);
      config.keyAsName = false;
    }
    names.set(key, config.name);
  }
  return names;
}

/** True for a table that `table()` or `extend()` made. */
export function isLwTable(value: unknown): value is AnyLwTable {
  return typeof value === 'object' && value !== null && LW_TABLE in value;
}

/** The module, key, builders and base of a table from `table()` or `extend()`. */
export function metaOf(t: AnyLwTable): LwTableMeta<any> {
  return t[LW_TABLE];
}

/** Every table that `table()` and `extend()` made in this process, in order. */
const registry: AnyLwTable[] = [];

/**
 * The tables that `table()` and `extend()` made in this process, in order. A base table and its
 * extensions are separate entries with one identity. Erasure reads the list. Table definitions are
 * code, so each replica of an app has the same list.
 */
export function registeredTables(): readonly AnyLwTable[] {
  return registry;
}

function build<C extends ColumnMap>(meta: LwTableMeta<C>): LwTable<C> {
  const names = nameColumns(meta.columns);
  const tenantKey = [...names].find(([, name]) => name === 'tenant_id')?.[0];
  const where = `${meta.module}.${meta.key}`;
  const extra = (self: Record<string, any>): PgTableExtraConfigValue[] => {
    const items: PgTableExtraConfigValue[] = [...(tenantKey ? [index().on(self[tenantKey])] : []), ...(meta.extra ? meta.extra(self) : [])];
    return meta.softDelete ? partialUniques(self, items, meta.columns, where) : items;
  };
  if (meta.softDelete) markColumnUniques(meta.columns, resolveTableName(meta.module, meta.key));
  const t = pgTable(resolveTableName(meta.module, meta.key), meta.columns, extra) as unknown as LwTable<C>;
  Object.defineProperty(t, LW_TABLE, { value: meta, enumerable: false });
  registry.push(t);
  return t;
}

function optionsOf(arg: ExtraConfig | TableOptions | undefined): TableOptions {
  if (arg === undefined) return {};
  return typeof arg === 'function' ? { extra: arg } : arg;
}

/**
 * Defines a table of a module. The physical name comes from the table map:
 * `<module>_<key>` by default, the key alone for the `app` module. A `tenant_id` column gets an index.
 * The fourth argument is the extra config (indexes and constraints, as the third argument of
 * drizzle's `pgTable`), or `{ extra, softDelete }`.
 */
export function table<C extends ColumnMap>(module: string, key: string, columns: C, options: TableOptions & { softDelete: true }): LwTable<C & { deletedAt: DeletedAtColumn }>;
export function table<C extends ColumnMap>(module: string, key: string, columns: C, options?: ExtraConfig | TableOptions): LwTable<C>;
export function table<C extends ColumnMap>(module: string, key: string, columns: C, options?: ExtraConfig | TableOptions): AnyLwTable {
  const { extra, softDelete = false } = optionsOf(options);
  const all = softDelete ? { ...columns, ...softDeleteColumns(columns, `${module}.${key}`) } : columns;
  return build({ module, key, columns: all as C, extra, base: undefined, softDelete });
}

/**
 * Adds columns to a framework table. The result is the same physical table with
 * the base columns and the new columns. Framework code keeps the base table.
 * Throws `db.extend.exists` for a column that the table already has, and `db.extend.not-null`
 * for a NOT NULL column without a SQL default.
 */
export function extend<T extends AnyLwTable, C extends ColumnMap>(base: T, columns: C): LwTable<ColumnsOf<T> & C> {
  const meta = metaOf(base);
  const where = `${meta.module}.${meta.key}`;
  const taken = nameColumns(meta.columns);
  const takenNames = new Set(taken.values());
  for (const [key, name] of nameColumns(columns)) {
    if (taken.has(key) || takenNames.has(name)) {
      throw new LaunchwrightError('db.extend.exists', `Table ${where} already has a column "${key}" (${name}). Pick another name.`, {
        context: { module: meta.module, key: meta.key, column: key },
      });
    }
    const config = configOf(columns[key] as PgColumnBuilderBase);
    if (config.notNull && config.default === undefined && config.generated === undefined) {
      throw new LaunchwrightError(
        'db.extend.not-null',
        `Extension column "${key}" of ${where} is NOT NULL with no SQL default. Call .nullable() or .default(), so that framework code that inserts rows keeps working.`,
        { context: { module: meta.module, key: meta.key, column: key } },
      );
    }
  }
  return build({
    module: meta.module,
    key: meta.key,
    columns: { ...meta.columns, ...columns } as ColumnsOf<T> & C,
    extra: meta.extra,
    base: meta.base ?? base,
    softDelete: meta.softDelete,
  });
}

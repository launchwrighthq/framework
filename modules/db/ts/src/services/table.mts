// `table()` and `extend()`.
import { type BuildColumns, getTableColumns } from 'drizzle-orm';
import { index, type PgColumn, type PgColumnBuilderBase, type PgTable, type PgTableExtraConfigValue, type PgTableWithColumns, pgTable } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { LW_TABLE, resolveTableName, sqlCase, type TableIdentity } from './names.mts';
import { renderName } from './render-map.mts';
import { type DeletedAtColumn, markColumnUniques, partialUniques, softDeleteColumns } from './soft-delete-schema.mts';
import { checkTenantPrimary, markTenantUniques, tenantColumns, type TenantIdColumn, tenantKeys } from './tenant-schema.mts';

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
  /** True: a tenant table. False: a table that all tenants share. Undefined: not declared. */
  readonly tenant: boolean | undefined;
}

/** The fourth argument of `table()`: the extra config, soft delete, and the tenant option. */
export interface TableOptions {
  extra?: ExtraConfig;
  /**
   * Adds a nullable `deleted_at` column (key `deletedAt`). Each unique index and unique
   * constraint becomes a unique index with `WHERE deleted_at IS NULL`, so a deleted email can
   * sign up again.
   */
  softDelete?: boolean;
  /**
   * True adds a NOT NULL `tenant_id` column (key `tenantId`) that an insert takes from the ambient
   * tenant. Each unique key then starts with the tenant, except a key in `acrossTenants()`. A
   * natural primary key without the tenant throws `db.tenant.primary`. False marks a shared table.
   */
  tenant?: boolean;
}

type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';

/** One character of `SqlCase`: `H` after the character `P`. */
type SqlCaseChar<H extends string, P extends string> = H extends '-'
  ? '_'
  : H extends Lowercase<H>
    ? H
    : P extends Digit
      ? `_${Lowercase<H>}`
      : P extends Uppercase<P>
        ? Lowercase<H>
        : `_${Lowercase<H>}`;

/** The type form of `sqlCase`: `renderJobs` is `render_jobs`, `ai-media` is `ai_media`. */
export type SqlCase<S extends string, P extends string = '', Out extends string = ''> = S extends `${infer H}${infer T}` ? SqlCase<T, H, `${Out}${SqlCaseChar<H, P>}`> : Out;

/**
 * The type of the table name of `table(module, key)`, as `defaultTableName` gives it: the key for
 * module `app`, else `<module>_<key>`. Drizzle keys the row of a join by this type. A module or a
 * key that is not a literal gives `string`. The type does not read a table map.
 */
export type TableNameOf<M extends string, K extends string> = string extends M | K ? string : M extends 'app' ? SqlCase<K> : `${SqlCase<M>}_${SqlCase<K>}`;

/**
 * A drizzle table that `table()` or `extend()` made. It keeps its default name; a Db renames it
 * under its table map. `N` is the type of the name.
 */
export type LwTable<C extends ColumnMap = ColumnMap, N extends string = string> = PgTableWithColumns<{
  name: N;
  schema: undefined;
  columns: BuildColumns<N, C, 'pg'>;
  dialect: 'pg';
}> & { readonly [LW_TABLE]: LwTableMeta<C> };

/** The type of the name of a table: a literal for a table from `table()`, else `string`. */
export type NameOf<T extends AnyLwTable> = T['_']['name'];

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

/** The keys of the table name and the unaliased name on a drizzle table: `Table.Symbol`, which drizzle types leave out. */
const DRIZZLE_NAME = Symbol.for('drizzle:Name');
const DRIZZLE_ORIGINAL_NAME = Symbol.for('drizzle:OriginalName');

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

function build<C extends ColumnMap, N extends string>(meta: LwTableMeta<C>): LwTable<C, N> {
  const names = nameColumns(meta.columns);
  const tenantKey = [...names].find(([, name]) => name === 'tenant_id')?.[0];
  const where = `${meta.module}.${meta.key}`;
  const extra = (self: Record<string, any>): PgTableExtraConfigValue[] => {
    const declared: PgTableExtraConfigValue[] = [...(tenantKey ? [index().on(self[tenantKey])] : []), ...(meta.extra ? meta.extra(self) : [])];
    const items = meta.tenant ? tenantKeys(self, declared, meta.columns, where) : declared;
    return meta.softDelete ? partialUniques(self, items, meta.columns, where) : items;
  };
  const name = resolveTableName(meta.module, meta.key);
  if (meta.tenant) markTenantUniques(meta.columns, name);
  if (meta.softDelete) markColumnUniques(meta.columns, name);
  const t = pgTable(name, meta.columns, extra) as unknown as LwTable<C, N>;
  if (meta.tenant) checkTenantPrimary(Object.values(getTableColumns(t as unknown as PgTable)) as PgColumn[], where);
  Object.defineProperty(t, LW_TABLE, { value: meta, enumerable: false });
  // A Db with `renameBy: 'identity'` builds and renders its queries under a render map. Only a
  // table of `table()` reads it, so another table with the same name keeps that name.
  const named: PropertyDescriptor = { get: () => renderName(meta.module, meta.key, name), enumerable: true, configurable: true };
  Object.defineProperties(t, { [DRIZZLE_NAME]: named, [DRIZZLE_ORIGINAL_NAME]: named });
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
 * drizzle's `pgTable`), or `{ extra, softDelete, tenant }`.
 */
export function table<M extends string, K extends string, C extends ColumnMap>(
  module: M,
  key: K,
  columns: C,
  options: TableOptions & { softDelete: true; tenant: true },
): LwTable<C & { tenantId: TenantIdColumn; deletedAt: DeletedAtColumn }, TableNameOf<M, K>>;
export function table<M extends string, K extends string, C extends ColumnMap>(
  module: M,
  key: K,
  columns: C,
  options: TableOptions & { tenant: true },
): LwTable<C & { tenantId: TenantIdColumn }, TableNameOf<M, K>>;
export function table<M extends string, K extends string, C extends ColumnMap>(
  module: M,
  key: K,
  columns: C,
  options: TableOptions & { softDelete: true },
): LwTable<C & { deletedAt: DeletedAtColumn }, TableNameOf<M, K>>;
export function table<M extends string, K extends string, C extends ColumnMap>(module: M, key: K, columns: C, options?: ExtraConfig | TableOptions): LwTable<C, TableNameOf<M, K>>;
export function table<C extends ColumnMap>(module: string, key: string, columns: C, options?: ExtraConfig | TableOptions): AnyLwTable {
  const { extra, softDelete = false, tenant } = optionsOf(options);
  const where = `${module}.${key}`;
  const all = { ...columns, ...(tenant ? tenantColumns(columns, where) : {}), ...(softDelete ? softDeleteColumns(columns, where) : {}) };
  return build({ module, key, columns: all as C, extra, base: undefined, softDelete, tenant });
}

/**
 * Adds columns to a framework table. The result is the same physical table with
 * the base columns and the new columns, and the name type of the base. Framework code keeps the base table.
 * Throws `db.extend.exists` for a column that the table already has, and `db.extend.not-null`
 * for a NOT NULL column without a SQL default.
 */
export function extend<T extends AnyLwTable, C extends ColumnMap>(base: T, columns: C): LwTable<ColumnsOf<T> & C, NameOf<T>> {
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
  return build<ColumnsOf<T> & C, NameOf<T>>({
    module: meta.module,
    key: meta.key,
    columns: { ...meta.columns, ...columns } as ColumnsOf<T> & C,
    extra: meta.extra,
    base: meta.base ?? base,
    softDelete: meta.softDelete,
    tenant: meta.tenant,
  });
}

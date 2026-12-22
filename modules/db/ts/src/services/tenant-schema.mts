// The schema side of a tenant table: the `tenant_id` column, and keys that start with the tenant.
import { is, SQL } from 'drizzle-orm';
import {
  type ExtraConfigColumn,
  index,
  IndexBuilder,
  type PgColumn,
  type PgColumnBuilderBase,
  type PgTableExtraConfigValue,
  PrimaryKeyBuilder,
  unique,
  UniqueConstraintBuilder,
  uuid,
} from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { requireTenant } from './tenant-context.mts';

/** The key of the column that `tenant: true` adds. */
const TENANT_KEY = 'tenantId';
const TENANT_NAME = 'tenant_id';

/** A one-column `.unique()` that became a unique constraint with the tenant. */
const TENANT_UNIQUE = Symbol.for('launchwright.db.tenantUnique');

/** A unique key that `acrossTenants()` marked. */
const ACROSS_TENANTS = Symbol.for('launchwright.db.acrossTenants');

/** The key types that a database sequence fills. */
const SERIAL_TYPES = new Set(['smallserial', 'serial', 'bigserial']);

const tenantIdBuilder = () =>
  uuid(TENANT_NAME)
    .notNull()
    .$defaultFn(() => requireTenant());

/** The builder type of the `tenantId` that `tenant: true` adds: NOT NULL, and optional in an insert. */
export type TenantIdColumn = ReturnType<typeof tenantIdBuilder>;

/** A unique index or a unique constraint of the extra config. */
export type UniqueKey = IndexBuilder | UniqueConstraintBuilder;

interface UniqueConfig {
  name: string;
  isUnique: boolean;
  uniqueName: string | undefined;
  uniqueType: string | undefined;
}

interface TenantUnique {
  name: string;
  nullsNotDistinct: boolean;
}

/** The `tenantId` column of a tenant table. A column of that key or name throws `db.tenant.declared`. */
export function tenantColumns(columns: Record<string, PgColumnBuilderBase>, where: string): { tenantId: TenantIdColumn } {
  for (const [key, builder] of Object.entries(columns)) {
    const name = (builder as unknown as { config: UniqueConfig }).config.name;
    if (key === TENANT_KEY || name === TENANT_NAME) {
      throw new LaunchwrightError('db.tenant.declared', `Table ${where} has tenant: true and its own column "${key}". The option adds tenant_id; remove the column.`, {
        context: { table: where, column: key },
      });
    }
  }
  return { tenantId: tenantIdBuilder() };
}

/** Marks a unique key that stays unique over all tenants. `table()` then leaves the tenant out of it. */
export function markAcrossTenants<K extends UniqueKey>(key: K): K {
  Object.defineProperty(key, ACROSS_TENANTS, { value: true, enumerable: false, configurable: true });
  return key;
}

/**
 * Turns each one-column `.unique()` of a tenant table into a mark, so drizzle makes no unique
 * constraint without the tenant. `tenantKeys` makes the constraint with the tenant for each mark.
 */
export function markTenantUniques(columns: Record<string, PgColumnBuilderBase>, tableName: string): void {
  for (const builder of Object.values(columns)) {
    const config = (builder as unknown as { config: UniqueConfig }).config;
    if (!config.isUnique) continue;
    const mark: TenantUnique = {
      name: config.uniqueName ?? `${tableName}_${TENANT_NAME}_${config.name}_unique`,
      nullsNotDistinct: config.uniqueType === 'not distinct',
    };
    Object.defineProperty(builder, TENANT_UNIQUE, { value: mark, enumerable: false, configurable: true });
    config.isUnique = false;
    config.uniqueName = undefined;
  }
}

function primaryError(where: string, columns: string[]): LaunchwrightError {
  return new LaunchwrightError(
    'db.tenant.primary',
    `Table ${where} has tenant: true and the primary key (${columns.join(', ')}) without tenant_id, so two tenants cannot hold the same key. Use col.id(), or primaryKey({ columns: [t.tenantId, ...] }) in the extra config.`,
    { context: { table: where, columns } },
  );
}

/** True for a key that the writer does not choose: a UUID, a sequence, or an SQL default. */
function isGenerated(column: PgColumn): boolean {
  const type = column.getSQLType().toLowerCase();
  return type === 'uuid' || SERIAL_TYPES.has(type) || column.generatedIdentity !== undefined || is(column.default, SQL);
}

/** Refuses a one-column natural primary key with `db.tenant.primary`. */
export function checkTenantPrimary(columns: PgColumn[], where: string): void {
  const natural = columns.find((c) => c.primary && !isGenerated(c));
  if (natural) throw primaryError(where, [natural.name]);
}

/** The columns of a key with the tenant first. An expression stays as it is. */
function tenantFirst<T extends object>(columns: T[], tenant: T): T[] {
  return [tenant, ...columns.filter((c) => is(c, SQL) || (c as { name?: string }).name !== TENANT_NAME)];
}

/** One extra item of a tenant table. `config` and `columns` are internal in the drizzle types; the builders hold them at run time. */
function withTenant(tenant: PgColumn, item: PgTableExtraConfigValue, where: string): PgTableExtraConfigValue {
  if (ACROSS_TENANTS in item) return item;
  if (is(item, IndexBuilder)) {
    const { config } = item as unknown as { config: { unique: boolean; columns: object[] } };
    if (!config.unique) return item;
    // An index holds its own copy of each column, with the order, so `index()` makes the copy.
    const own = index().on(tenant as ExtraConfigColumn) as unknown as { config: { columns: [object] } };
    config.columns = tenantFirst(config.columns, own.config.columns[0]);
  } else if (is(item, UniqueConstraintBuilder)) {
    const constraint = item as unknown as { columns: PgColumn[] };
    constraint.columns = tenantFirst(constraint.columns, tenant);
  } else if (is(item, PrimaryKeyBuilder)) {
    const names = (item as unknown as { columns: PgColumn[] }).columns.map((c) => c.name);
    if (!names.includes(TENANT_NAME)) throw primaryError(where, names);
  }
  return item;
}

/**
 * The extra items of a tenant table: each unique index and unique constraint gets `tenant_id` as
 * its first column, and each marked column gets such a constraint. A key from `acrossTenants()`
 * stays as it is. A composite primary key without the tenant throws `db.tenant.primary`.
 */
export function tenantKeys(self: Record<string, PgColumn>, items: PgTableExtraConfigValue[], columns: Record<string, PgColumnBuilderBase>, where: string): PgTableExtraConfigValue[] {
  const tenant = self[TENANT_KEY] as PgColumn;
  const out = items.map((item) => withTenant(tenant, item, where));
  for (const [key, builder] of Object.entries(columns)) {
    const mark = (builder as { [TENANT_UNIQUE]?: TenantUnique })[TENANT_UNIQUE];
    if (mark === undefined) continue;
    const constraint = unique(mark.name).on(tenant, self[key] as PgColumn);
    out.push(mark.nullsNotDistinct ? constraint.nullsNotDistinct() : constraint);
  }
  return out;
}

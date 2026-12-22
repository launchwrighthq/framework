// Tenant isolation in the data layer.
import { and, count, eq, getTableColumns, getTableName, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Db } from './client.mts';
import { isSoftDelete, notDeleted } from './soft-delete.mts';
import { type AnyLwTable, isLwTable, metaOf } from './table.mts';
import { ambientTenant, asTenant, checkTenantId, manyTenants } from './tenant-context.mts';
import { fallbackOf } from './tenant-render.mts';

/** The tenant of a single-tenant project. Its tenant row has this id. */
export const DEFAULT_TENANT_ID = '00000000-0000-0000-0000-000000000000';

/** The tenant of one request or one job. Bound per scope under `TENANT_SCOPE`. */
export interface TenantScope {
  readonly tenantId: string;
  /** The filter `tenant_id = <tenantId>` for a table. Throws `db.tenant.column` for a table without `tenant_id`. */
  of(t: AnyLwTable): SQL;
  /** The row with `tenantId` set. Throws `db.tenant.mismatch` when the row has another tenant. */
  stamp<T extends object>(row: T): T & { tenantId: string };
}

/** The table as `<module>.<key>`, else its SQL name. */
export function tableLabel(t: PgTable): string {
  if (!isLwTable(t)) return getTableName(t);
  const meta = metaOf(t);
  return `${meta.module}.${meta.key}`;
}

/** The `tenant_id` column of a table, or undefined. */
export function tenantColumn(t: PgTable): PgColumn | undefined {
  return Object.values(getTableColumns(t)).find((c) => c.name === 'tenant_id');
}

/** True for a table with `tenant: true`, also behind an alias. The Db filters its queries by the ambient tenant. */
export function isTenantTable(t: unknown): t is AnyLwTable {
  return isLwTable(t) && metaOf(t).tenant === true;
}

export function tenantScope(tenantId: string): TenantScope {
  checkTenantId(tenantId);
  return {
    tenantId,
    of(t) {
      const column = tenantColumn(t);
      if (!column) {
        throw new LaunchwrightError('db.tenant.column', `Table ${tableLabel(t)} has no tenant_id column, so it has no tenant filter.`, {
          context: { table: tableLabel(t) },
        });
      }
      return eq(column, tenantId);
    },
    stamp<T extends object>(row: T): T & { tenantId: string } {
      const given = (row as { tenantId?: unknown }).tenantId;
      if (given !== undefined && given !== tenantId) {
        throw new LaunchwrightError('db.tenant.mismatch', `The row has tenant ${String(given)}, but the scope is tenant ${tenantId}.`, {
          context: { tenantId, rowTenantId: given },
        });
      }
      return { ...row, tenantId };
    },
  };
}

/** The error for a query on a tenant-scoped table with no `TenantScope`. */
export function missingTenantScope(table?: string): LaunchwrightError {
  return new LaunchwrightError(
    'db.tenant.missing',
    `No TenantScope${table ? ` for table ${table}` : ''}. Bind TENANT_SCOPE in the request or job scope, or pass tenantScope(id). A query without it would read every tenant.`,
    { context: table ? { table } : {} },
  );
}

type Row<T extends AnyLwTable> = T['$inferSelect'];
type NewRow<T extends AnyLwTable> = Omit<T['$inferInsert'], 'tenantId'> & { tenantId?: string };
type Where = SQL | undefined;

/**
 * Queries on one table, filtered to one tenant when the table has `tenant_id`. On a soft-delete
 * table, the filter also hides the deleted rows; `withDeleted()` gives the queries without it.
 */
export interface ScopedQuery<T extends AnyLwTable> {
  readonly table: T;
  readonly scope: TenantScope | undefined;
  /** The tenant filter, the soft delete filter, AND each condition. */
  where(...conditions: Where[]): SQL | undefined;
  /** The same queries, with the deleted rows of a soft-delete table. */
  withDeleted(): ScopedQuery<T>;
  select(...conditions: Where[]): Promise<Row<T>[]>;
  first(...conditions: Where[]): Promise<Row<T> | undefined>;
  count(...conditions: Where[]): Promise<number>;
  /** Inserts rows with `tenantId` set from the scope. */
  insert(rows: NewRow<T> | NewRow<T>[]): Promise<Row<T>[]>;
  /** Updates the rows of the tenant. A change of `tenantId` throws `db.tenant.mismatch`. */
  update(values: Partial<NewRow<T>>, ...conditions: Where[]): Promise<Row<T>[]>;
  delete(...conditions: Where[]): Promise<Row<T>[]>;
}

/**
 * Runs a query of `scopedQuery` on a `tenant: true` table in the tenant of `scope`, and the Db adds
 * the filter. An ambient tenant other than `scope` throws `db.tenant.mismatch`. In `inTenants`, a
 * write throws `db.tenant.many`.
 */
async function inScope<T>(db: Db, table: AnyLwTable, scope: TenantScope, use: 'read' | 'write', fn: () => PromiseLike<T>): Promise<T> {
  const ambient = ambientTenant(fallbackOf(db));
  const tenant = checkTenantId(scope.tenantId);
  if (ambient.kind === 'one' && ambient.tenant === tenant) return fn();
  if (ambient.kind === 'one' || (ambient.kind === 'many' && !ambient.tenants.includes(tenant))) {
    const bound = ambient.kind === 'one' ? ambient.tenant : ambient.tenants.join(', ');
    throw new LaunchwrightError('db.tenant.mismatch', `The scope of the query on ${tableLabel(table)} is tenant ${tenant}, but the ambient tenant is ${bound}.`, {
      context: { table: tableLabel(table), tenantId: tenant, ambient: bound },
    });
  }
  if (ambient.kind === 'many' && use === 'write') throw manyTenants(tableLabel(table));
  return asTenant(tenant, fn);
}

/**
 * The repository helper for one table. For a table with `tenant_id`, a missing scope throws
 * `db.tenant.missing` here, so no query can read or change the rows of every tenant.
 * For a table without `tenant_id`, the scope is not used. On a `tenant: true` table, the scope must
 * be the ambient tenant when there is one, else a query rejects with `db.tenant.mismatch`.
 */
export function scopedQuery<T extends AnyLwTable>(db: Db, table: T, scope?: TenantScope): ScopedQuery<T> {
  const scoped = tenantColumn(table) !== undefined;
  if (scoped && !scope) throw missingTenantScope(tableLabel(table));
  return queries(db, table, scoped ? scope : undefined, isSoftDelete(table));
}

function queries<T extends AnyLwTable>(db: Db, table: T, active: TenantScope | undefined, hideDeleted: boolean): ScopedQuery<T> {
  const t = table as unknown as PgTable;
  const alive = hideDeleted ? [notDeleted(table)] : [];
  const where = (...conditions: Where[]): SQL | undefined => and(...(active ? [active.of(table)] : []), ...alive, ...conditions);
  // The Db adds the tenant condition of a `tenant: true` table, so its queries here leave it out.
  const filtered = active !== undefined && isTenantTable(table) ? active : undefined;
  const own = filtered ? (...conditions: Where[]): SQL | undefined => and(...alive, ...conditions) : where;
  const run = <R,>(use: 'read' | 'write', fn: () => Promise<R>): Promise<R> => (filtered ? inScope(db, table, filtered, use, fn) : fn());
  const stamp = <R extends object>(row: R): R => (active ? active.stamp(row) : row);
  const q = db as unknown as {
    select(fields?: unknown): any;
    insert(t: PgTable): any;
    update(t: PgTable): any;
    delete(t: PgTable): any;
  };
  return {
    table,
    scope: active,
    where,
    withDeleted: () => queries(db, table, active, false),
    select: (...conditions) => run('read', () => q.select().from(t).where(own(...conditions))),
    async first(...conditions) {
      const rows = await run<Row<T>[]>('read', () => q.select().from(t).where(own(...conditions)).limit(1));
      return rows[0];
    },
    async count(...conditions) {
      const rows = await run<Array<{ n: number }>>('read', () => q.select({ n: count() }).from(t).where(own(...conditions)));
      return Number(rows[0]?.n ?? 0);
    },
    async insert(rows) {
      const stamped = (Array.isArray(rows) ? rows : [rows]).map(stamp);
      return run('write', () => q.insert(t).values(stamped).returning());
    },
    async update(values, ...conditions) {
      if (active) stamp(values);
      return run('write', () => q.update(t).set(values).where(own(...conditions)).returning());
    },
    delete: (...conditions) => run('write', () => q.delete(t).where(own(...conditions)).returning()),
  };
}

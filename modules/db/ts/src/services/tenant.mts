// Tenant isolation in the data layer.
import { and, count, eq, getTableColumns, getTableName, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Db } from './client.mts';
import { isSoftDelete, notDeleted } from './soft-delete.mts';
import { type AnyLwTable, isLwTable, metaOf } from './table.mts';

/** The tenant of a single-tenant project. Its tenant row has this id. */
export const DEFAULT_TENANT_ID = '00000000-0000-0000-0000-000000000000';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The tenant of one request or one job. Bound per scope under `TENANT_SCOPE`. */
export interface TenantScope {
  readonly tenantId: string;
  /** The filter `tenant_id = <tenantId>` for a table. Throws `db.tenant.column` for a table without `tenant_id`. */
  of(t: AnyLwTable): SQL;
  /** The row with `tenantId` set. Throws `db.tenant.mismatch` when the row has another tenant. */
  stamp<T extends object>(row: T): T & { tenantId: string };
}

function describe(t: PgTable): string {
  if (!isLwTable(t)) return getTableName(t);
  const meta = metaOf(t);
  return `${meta.module}.${meta.key}`;
}

/** The `tenant_id` column of a table, or undefined. */
export function tenantColumn(t: PgTable): PgColumn | undefined {
  return Object.values(getTableColumns(t)).find((c) => c.name === 'tenant_id');
}

export function tenantScope(tenantId: string): TenantScope {
  if (!UUID.test(tenantId)) {
    throw new LaunchwrightError('db.tenant.invalid', `Tenant id "${tenantId}" is not a UUID.`, { context: { tenantId } });
  }
  return {
    tenantId,
    of(t) {
      const column = tenantColumn(t);
      if (!column) {
        throw new LaunchwrightError('db.tenant.column', `Table ${describe(t)} has no tenant_id column, so it has no tenant filter.`, {
          context: { table: describe(t) },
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
 * The repository helper for one table. For a table with `tenant_id`, a missing scope throws
 * `db.tenant.missing` here, so no query can read or change the rows of every tenant.
 * For a table without `tenant_id`, the scope is not used.
 */
export function scopedQuery<T extends AnyLwTable>(db: Db, table: T, scope?: TenantScope): ScopedQuery<T> {
  const scoped = tenantColumn(table) !== undefined;
  if (scoped && !scope) throw missingTenantScope(describe(table));
  return queries(db, table, scoped ? scope : undefined, isSoftDelete(table));
}

function queries<T extends AnyLwTable>(db: Db, table: T, active: TenantScope | undefined, hideDeleted: boolean): ScopedQuery<T> {
  const t = table as unknown as PgTable;
  const filters = [...(active ? [active.of(table)] : []), ...(hideDeleted ? [notDeleted(table)] : [])];
  const where = (...conditions: Where[]): SQL | undefined => and(...filters, ...conditions);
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
    select: (...conditions) => q.select().from(t).where(where(...conditions)),
    async first(...conditions) {
      const rows: Row<T>[] = await q.select().from(t).where(where(...conditions)).limit(1);
      return rows[0];
    },
    async count(...conditions) {
      const rows: Array<{ n: number }> = await q.select({ n: count() }).from(t).where(where(...conditions));
      return Number(rows[0]?.n ?? 0);
    },
    async insert(rows) {
      return q.insert(t).values((Array.isArray(rows) ? rows : [rows]).map(stamp)).returning();
    },
    async update(values, ...conditions) {
      if (active) stamp(values);
      return q.update(t).set(values).where(where(...conditions)).returning();
    },
    delete: (...conditions) => q.delete(t).where(where(...conditions)).returning(),
  };
}

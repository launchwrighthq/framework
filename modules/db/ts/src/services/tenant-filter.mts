// The tenant conditions that the dialect of a Db adds to the FROM, the joins and the WHERE of a query.
import { eq, getTableName, inArray, type SQL, sql, Subquery } from 'drizzle-orm';
import type { PgColumn, PgDialect, PgSelectConfig, PgSelectJoinConfig, PgTable } from 'drizzle-orm/pg-core';
import { isTenantTable, tableLabel, tenantColumn } from './tenant.mts';
import { manyTenants, missingTenant } from './tenant-context.mts';
import { seal } from './tenant-raw.mts';
import { late, type TenantFallback } from './tenant-render.mts';

type Source = PgSelectConfig['table'];

/** The tenant condition of the tenant table `t`. A write refuses the frame of `inTenants`. */
export function tenantCondition(t: PgTable, use: 'read' | 'write', fallback: TenantFallback): SQL {
  const column = tenantColumn(t) as PgColumn;
  return late(fallback, (ambient) => {
    switch (ambient.kind) {
      case 'none':
        throw missingTenant(tableLabel(t));
      case 'across':
        return sql`true`;
      case 'many':
        if (use === 'write') throw manyTenants(tableLabel(t));
        return ambient.tenants.length === 0 ? sql`false` : inArray(column, [...ambient.tenants]);
      case 'one':
        return eq(column, ambient.tenant);
    }
  });
}

/** `own` AND the condition of the caller, in parentheses, because raw SQL can hold an `or`. */
export function andCaller(own: SQL[], caller: SQL | undefined): SQL | undefined {
  if (own.length === 0) return caller;
  const tenant = sql.join(own, sql` and `);
  return caller === undefined ? tenant : sql`${tenant} and (${caller})`;
}

/** The WHERE of a write to `t`, with the tenant condition of a tenant table. */
export function writeWhere(t: PgTable, where: SQL | undefined, fallback: TenantFallback): SQL | undefined {
  return isTenantTable(t) ? andCaller([tenantCondition(t, 'write', fallback)], where) : where;
}

/** `select * from t where <tenant>`, with the alias of `t`. */
function filteredRows(dialect: PgDialect, t: PgTable, fallback: TenantFallback): SQL {
  // `buildFromTable` is private in the drizzle types. It writes the alias of a table.
  const from = (dialect as unknown as { buildFromTable(t: PgTable): SQL }).buildFromTable(t);
  return sql`select * from ${from} where ${tenantCondition(t, 'read', fallback)}`;
}

/** A tenant table as a filtered subquery under its own name or alias. */
function derived(dialect: PgDialect, source: Source, fallback: TenantFallback): Source {
  return isTenantTable(source) ? new Subquery(filteredRows(dialect, source, fallback), {}, getTableName(source)) : source;
}

/** The source of `$count` for a tenant table: `(select * from t where <tenant>) t`. Any other source stays. */
export function countSource<T>(dialect: PgDialect, source: T, fallback: TenantFallback): T | SQL {
  if (!isTenantTable(source)) return source;
  const table: PgTable = source;
  return seal(sql`(${filteredRows(dialect, table, fallback)}) ${table}`, new Set(), fallback);
}

/** The parts of a query that name its tables. */
export interface Sources<S extends Source | undefined> {
  table: S;
  joins: PgSelectJoinConfig[] | undefined;
  where: SQL | undefined;
}

/**
 * The FROM table and the joins of a query with the tenant conditions. An inner or a left join takes
 * its condition in ON, and the FROM table and a cross join in WHERE. With a right or a full join,
 * neither place removes the unmatched rows of another tenant, so each tenant table becomes a
 * filtered subquery.
 */
export function filterSources<S extends Source | undefined>(dialect: PgDialect, query: Sources<S>, fallback: TenantFallback): Sources<S> {
  const { table, joins, where } = query;
  if (joins?.some((j) => j.joinType === 'right' || j.joinType === 'full')) {
    return {
      table: (table && derived(dialect, table, fallback)) as S,
      joins: joins.map((j) => ({ ...j, table: derived(dialect, j.table, fallback) })),
      where,
    };
  }
  const own = isTenantTable(table) ? [tenantCondition(table, 'read', fallback)] : [];
  const filtered = joins?.map((j) => {
    if (!isTenantTable(j.table)) return j;
    const tenant = tenantCondition(j.table, 'read', fallback);
    if (j.on !== undefined) return { ...j, on: andCaller([tenant], j.on) };
    own.push(tenant);
    return j;
  });
  return { table, joins: filtered, where: andCaller(own, where) };
}

// Refuses raw SQL on a tenant table outside a raw frame.
import { Column, is, Param, SQL, sql, Subquery, Table } from 'drizzle-orm';
import type { PgSelectConfig } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { TableNames } from './tenant-names.mts';
import { late, type TenantFallback } from './tenant-render.mts';
import { scanTables, sealSql } from './tenant-scan.mts';

/** Marks `out` as built by a filtering dialect. With `raw` tables, the render refuses it outside a raw frame. */
export function seal(out: SQL, raw: ReadonlySet<string>, fallback: TenantFallback): SQL {
  return sealSql(raw.size === 0 ? out : sql`${out}${rawGuard(raw, fallback)}`);
}

/** An empty chunk that throws `db.tenant.raw` at render time, except in `rawInTenant` and `acrossTenants`. */
export function rawGuard(tables: ReadonlySet<string>, fallback: TenantFallback): SQL {
  return late(fallback, (ambient) => {
    if (ambient.kind === 'across' || (ambient.kind === 'one' && ambient.raw)) return sql.empty();
    const list = [...tables];
    throw new LaunchwrightError(
      'db.tenant.raw',
      `Raw SQL reads ${list.join(', ')}, and the client cannot add the tenant to it. Use the query builder of the Db, or write the tenant condition inside rawInTenant(reason, fn). Mark a view that holds no tenant rows with sharedView(view).`,
      { context: { tables: list } },
    );
  });
}

/** The expressions of a field selection, which can nest. A whole table gives its columns only. */
function expressions(fields: object): unknown[] {
  return Object.values(fields).flatMap((field: unknown) => {
    if (typeof field !== 'object' || field === null || is(field, Column) || is(field, Table)) return [];
    return is(field, SQL) || is(field, SQL.Aliased) || is(field, Subquery) || is(field, Param) ? [field] : expressions(field);
  });
}

/** The tenant tables that the caller of a select names in raw SQL. */
export function rawInSelect(names: TableNames, config: PgSelectConfig): Set<string> {
  const { fields, fieldsFlat, distinct, joins = [], table } = config;
  const found = scanTables(names, [
    ...(config.withList ?? []),
    ...(fieldsFlat ? fieldsFlat.map((f) => f.field) : expressions(fields)),
    ...(typeof distinct === 'object' ? distinct.on : []),
    ...joins.map((j) => j.on),
    ...[config.where, config.having, config.limit, config.offset, ...(config.orderBy ?? []), ...(config.groupBy ?? [])],
    ...config.setOperators.flatMap((o) => [o.rightSelect, ...(o.orderBy ?? []), o.limit, o.offset]),
  ]);
  return union(found, rawSources(names, [table, ...joins.map((j) => j.table)]));
}

/** What the tables and the joins `sources` of a query read past the filter of the dialect. */
export function rawSources(names: TableNames, sources: readonly unknown[]): Set<string> {
  return scanTables(names, sources.map((s) => names.unfiltered(s)), 'table');
}

/** Every item of `sets`. */
export function union(...sets: ReadonlySet<string>[]): Set<string> {
  return new Set(sets.flatMap((s) => [...s]));
}

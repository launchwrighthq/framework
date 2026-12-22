// The tenant in the rows that a write puts into a tenant table: insert, upsert, insert from a select, and set.
import { getTableColumns, is, Param, SQL, sql, StringChunk } from 'drizzle-orm';
import { getTableConfig, type PgColumn, type PgDialect, type PgInsertConfig, type PgSelectConfig, type PgTable } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { isTenantTable, tableLabel, tenantColumn } from './tenant.mts';
import { manyTenants, missingTenant } from './tenant-context.mts';
import { andCaller, tenantCondition } from './tenant-filter.mts';
import { late, type TenantFallback } from './tenant-render.mts';

/** The tenant column of the tenant table `t`, with its key in the table object. */
function tenantField(t: PgTable): { key: string; column: PgColumn } {
  const column = tenantColumn(t) as PgColumn;
  const entry = Object.entries(getTableColumns(t)).find(([, c]) => c.name === column.name) as [string, PgColumn];
  return { key: entry[0], column };
}

function isUnset(value: unknown): boolean {
  return value === undefined || (is(value, Param) && value.value === undefined);
}

function isTenant(value: unknown, tenant: string): boolean {
  return is(value, Param) && typeof value.value === 'string' && value.value.toLowerCase() === tenant;
}

function mismatch(t: PgTable, tenant: string, given: unknown): LaunchwrightError {
  const text = is(given, Param) && typeof given.value === 'string' ? `tenant ${given.value}` : 'a tenant that is not a plain id';
  return new LaunchwrightError('db.tenant.mismatch', `The write to ${tableLabel(t)} names ${text}, but the ambient tenant is ${tenant}. Leave the tenant out, or use asTenant(id, fn).`, {
    context: { table: tableLabel(t), tenantId: tenant },
  });
}

/** The tenant that a write puts into a row of `t`. `given` is the value of the caller, if any. */
function writtenTenant(t: PgTable, column: PgColumn, given: unknown, fallback: TenantFallback): SQL {
  return late(fallback, (ambient) => {
    switch (ambient.kind) {
      case 'none':
        throw missingTenant(tableLabel(t));
      case 'many':
        throw manyTenants(tableLabel(t));
      case 'across':
        if (!isUnset(given)) return sql`${given}`;
        throw new LaunchwrightError('db.tenant.missing', `An insert into ${tableLabel(t)} in acrossTenants() must name its tenant. Set the tenant in each row.`, {
          context: { table: tableLabel(t) },
        });
      case 'one':
        if (isUnset(given) || isTenant(given, ambient.tenant)) return sql`${sql.param(ambient.tenant, column)}`;
        throw mismatch(t, ambient.tenant, given);
    }
  });
}

/** The `set` of an update or an upsert, where a change of the tenant throws `db.tenant.mismatch`. */
export function filterSet<S extends Record<string, unknown>>(t: PgTable, set: S, fallback: TenantFallback): S {
  if (!isTenantTable(t)) return set;
  const { key, column } = tenantField(t);
  return set[key] === undefined ? set : { ...set, [key]: writtenTenant(t, column, set[key], fallback) };
}

/** The select of an `insert ... select`, with the ambient tenant in place of its tenant field. */
function stampedSelect(dialect: PgDialect, t: PgTable, config: PgSelectConfig, fallback: TenantFallback): SQL {
  const { key, column } = tenantField(t);
  const field = config.fields[key];
  const given = is(field, SQL.Aliased) ? field.sql : field;
  const tenant = late(fallback, (ambient) => (ambient.kind === 'across' ? sql`${given}` : sql`${writtenTenant(t, column, undefined, fallback)}::uuid`));
  type Right = PgSelectConfig['setOperators'][number]['rightSelect'];
  return dialect.buildSelectQuery({
    ...config,
    fields: { ...config.fields, [key]: tenant },
    setOperators: config.setOperators.map((o) => ({
      ...o,
      rightSelect: { getSQL: () => stampedSelect(dialect, t, (o.rightSelect as unknown as { config: PgSelectConfig }).config, fallback) } as unknown as Right,
    })),
  });
}

/**
 * The insert config with the values that drizzle takes from `$defaultFn()` and `$onUpdate()` in each
 * row, so the check of raw SQL sees them. The tenant column of a tenant table stays unset.
 */
export function withDefaults(config: PgInsertConfig): PgInsertConfig {
  const { table: t, values, select } = config;
  if (select) return config;
  const skip = isTenantTable(t) ? tenantField(t).key : undefined;
  const made = Object.entries(getTableColumns(t)).flatMap(([key, column]) => {
    // Drizzle runs `$onUpdate()` in an insert only for a column without an SQL default.
    const make = column.defaultFn ?? (column.default ? undefined : column.onUpdateFn);
    return make === undefined || key === skip ? [] : [{ key, column, make }];
  });
  if (made.length === 0) return config;
  const rows = (values as Record<string, Param | SQL>[]).map((row) => {
    const out = { ...row };
    for (const { key, column, make } of made) {
      if (!isUnset(out[key])) continue;
      const value: unknown = make();
      out[key] = is(value, SQL) ? value : new Param(value, column);
    }
    return out;
  });
  return { ...config, values: rows };
}

/** The values that an insert writes: those of the caller in `config`, or the select of `filtered`. */
export function writtenValues(config: PgInsertConfig, filtered: PgInsertConfig): unknown[] {
  if (config.select) return [filtered.values];
  return (config.values as Record<string, unknown>[]).flatMap((row) => Object.values(row).filter((value) => !isUnset(value)));
}

/** A filtered insert, and the table when its rows come from raw SQL, whose tenant the client cannot check. */
export interface FilteredInsert {
  config: PgInsertConfig;
  raw: ReadonlySet<string>;
}

/** The insert config with the tenant in each row, in the select and in the conflict clause. */
export function filterInsert(dialect: PgDialect, config: PgInsertConfig, fallback: TenantFallback): FilteredInsert {
  const none: ReadonlySet<string> = new Set();
  const { table: t, values, select, onConflict } = config;
  // `insert().select((qb) => ...)` gives the builder a plain dialect, so the select is built here.
  const selected = select ? (values as unknown as { config?: PgSelectConfig }).config : undefined;
  const built = selected?.setOperators !== undefined ? selected : undefined;
  if (!isTenantTable(t)) return { config: built ? { ...config, values: dialect.buildSelectQuery(built) } : config, raw: none };
  const { key, column } = tenantField(t);
  const conflict = onConflict === undefined ? {} : { onConflict: filterConflict(dialect, t, onConflict, fallback) };
  if (!select) {
    const rows = values as Record<string, Param | SQL>[];
    return { config: { ...config, ...conflict, values: rows.map((row) => ({ ...row, [key]: writtenTenant(t, column, row[key], fallback) })) }, raw: none };
  }
  if (built) return { config: { ...config, ...conflict, values: stampedSelect(dialect, t, built, fallback) }, raw: none };
  return { config: { ...config, ...conflict }, raw: new Set([tableLabel(t)]) };
}

const uniqueKeys = new WeakMap<PgTable, string[][]>();

/** The column names of each primary and unique key of `t`. A key with an expression is left out. */
function uniqueKeysOf(t: PgTable): string[][] {
  const known = uniqueKeys.get(t);
  if (known) return known;
  const { columns, primaryKeys, uniqueConstraints, indexes } = getTableConfig(t);
  const keys = [
    ...columns.filter((c) => c.primary || c.isUnique).map((c) => [c.name]),
    ...[...primaryKeys, ...uniqueConstraints].map((k) => k.columns.map((c) => c.name)),
    ...indexes
      .filter((i) => i.config.unique)
      .map((i) => i.config.columns.map((c) => (c as { name?: string }).name))
      .filter((k): k is string[] => k.every((n) => n !== undefined)),
  ];
  uniqueKeys.set(t, keys);
  return keys;
}

function sameColumns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((n) => b.includes(n));
}

/** The text of a chunk that holds text only, else undefined. */
function textOf(chunk: unknown): string | undefined {
  if (is(chunk, StringChunk)) return chunk.value.join('');
  return is(chunk, SQL) && chunk.queryChunks.every((c) => is(c, StringChunk)) ? chunk.queryChunks.map(textOf).join('') : undefined;
}

function unknownConflict(t: PgTable): LaunchwrightError {
  return new LaunchwrightError(
    'db.tenant.raw',
    `The tenant filter does not know the form of the conflict clause of the insert into ${tableLabel(t)}. Use onConflictDoUpdate or onConflictDoNothing with columns of the table.`,
    { context: { table: tableLabel(t) } },
  );
}

/**
 * The conflict target with the tenant first, unless its columns are already a whole key: the
 * primary key, a key in `acrossTenants()`, or a key that the caller gave with its tenant.
 */
function filterTarget(dialect: PgDialect, t: PgTable, target: string): string {
  const quoted = new Map(getTableConfig(t).columns.map((c) => [dialect.escapeName(c.name), c.name]));
  const found = target.match(/"(?:[^"]|"")*"/g) ?? [];
  const columns = found.map((name) => quoted.get(name)).filter((name) => name !== undefined);
  if (columns.length === 0 || columns.length !== found.length) throw unknownConflict(t);
  const tenant = tenantField(t).column.name;
  if (columns.includes(tenant) || uniqueKeysOf(t).some((key) => sameColumns(key, columns))) return target;
  return `${dialect.escapeName(tenant)},${target}`;
}

/**
 * The conflict clause with the tenant in its target and in the condition of its update. Drizzle
 * 0.45 writes the clause when the caller gives it, as `(<target>)<where> do nothing` or
 * `(<target>)<where> do update set <set><where><setWhere>`. Any other form throws.
 */
function filterConflict(dialect: PgDialect, t: PgTable, conflict: SQL, fallback: TenantFallback): SQL {
  if (textOf(conflict) === 'do nothing') return conflict;
  const chunks = conflict.queryChunks;
  const target = textOf(chunks[1]);
  if (textOf(chunks[0]) !== '(' || target === undefined || textOf(chunks[2]) !== ')') throw unknownConflict(t);
  const head = sql`(${sql.raw(filterTarget(dialect, t, target))})${chunks[3]}`;
  if (chunks.length === 5 && textOf(chunks[4]) === ' do nothing') return sql`${head} do nothing`;
  if (chunks.length !== 11 || textOf(chunks[4]) !== ' do update set ') throw unknownConflict(t);
  const where = (chunks[7] ?? chunks[9]) as SQL | undefined;
  return sql`${head} do update set ${chunks[5]} where ${andCaller([tenantCondition(t, 'write', fallback)], where?.queryChunks[1] as SQL | undefined)}`;
}

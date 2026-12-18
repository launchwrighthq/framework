// A declared rollup: measures, dims and person facts over the columns of one table. The engine
// writes the projection SQL and the trigger SQL from the declaration.
import { createHash } from 'node:crypto';
import { type Db, LW_TABLE, type TableIdentity } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { Column, getTableColumns, getTableName, is, SQL, sql, Subquery, Table, View } from 'drizzle-orm';
import { getTableConfig, type PgColumn, PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { HOUR_MS, type StatSource, type StatWindow, type TriggerSql } from '../types.mts';
import { firstAt, projectPeople, projectRows, type RollupPlan } from './projection.mts';
import { rollupTriggerSql } from './triggers.mts';

export const SOURCE_KEY = /^[a-z][a-z0-9_-]{0,62}$/;
const INTEGER_TYPES = new Set(['smallint', 'integer', 'bigint', 'smallserial', 'serial', 'bigserial']);

/** One measure of a declared rollup: `count()` or `sum(column)`. */
export interface Measure {
  readonly kind: 'count' | 'sum';
  readonly column: PgColumn | null;
  readonly where: SQL | null;
}

/** Adds 1 per row where `where` holds. */
export function count(opts: { where?: SQL | undefined } = {}): Measure {
  return { kind: 'count', column: null, where: opts.where ?? null };
}

/** Adds an integer column per row where `where` holds. Throws `stats.rollup.sum` for a column of another type. */
export function sum(column: PgColumn, opts: { where?: SQL | undefined } = {}): Measure {
  const type = column.getSQLType();
  if (!INTEGER_TYPES.has(type)) {
    throw new LaunchwrightError('stats.rollup.sum', `sum() adds an integer column. Column "${column.name}" is ${type}. Store the amount in integer units, such as cents.`, {
      context: { column: column.name, type },
    });
  }
  return { kind: 'sum', column, where: opts.where ?? null };
}

/** A column, or SQL over the columns of the rollup's table. */
export type DimSource = PgColumn | SQL;

/** A person fact: the distinct values of `who` per UTC day. `dims` names up to 2 dims of the rollup. */
export interface PersonFact<D extends string> {
  who: PgColumn | SQL;
  where?: SQL | undefined;
  dims?: readonly D[];
}

export interface RollupDef<M extends string, D extends string, F extends string> {
  /** Lower case letters, digits, `_` and `-`. A metric is `<key>.<measure>`. */
  key: string;
  /** A timestamptz column. Its UTC hour is the bucket of a row. */
  at: PgColumn;
  where?: SQL | undefined;
  dims?: Record<D, DimSource>;
  measures: Record<M, Measure>;
  people?: Record<F, PersonFact<NoInfer<D>>>;
  /** Default: the `tenantId` column of the table. */
  tenant?: PgColumn;
  /** Default 2. */
  trailingHours?: number;
  /** Default 7. */
  backfillDays?: number;
  retainedDays?: number;
  /** Default: config `stats.driver`. */
  driver?: string;
}

/** A rollup over one table, from `rollupOf`. */
export class DeclaredRollup<M extends string = string, D extends string = string, F extends string = string> implements StatSource<M, D, F> {
  readonly kind = 'declared' as const;
  readonly key: string;
  readonly version: string;
  readonly dims: readonly D[];
  readonly measures: readonly M[];
  readonly facts: readonly F[];
  readonly factDims: Readonly<Record<string, readonly D[]>>;
  readonly trailingHours: number;
  readonly backfillDays: number;
  readonly retainedDays: number | null;
  readonly driver: string | null;

  constructor(
    readonly table: PgTable,
    readonly plan: RollupPlan,
    def: RollupDef<M, D, F>,
  ) {
    this.key = def.key;
    this.dims = Object.keys(def.dims ?? {}) as D[];
    this.measures = Object.keys(def.measures) as M[];
    const people = Object.entries<PersonFact<D>>(def.people ?? ({} as Record<F, PersonFact<D>>));
    this.facts = people.map(([name]) => name as F);
    this.factDims = Object.fromEntries(people.map(([name, fact]) => [name, fact.dims ?? []]));
    this.trailingHours = plan.trailingHours;
    this.backfillDays = def.backfillDays ?? 7;
    this.retainedDays = def.retainedDays ?? null;
    this.driver = def.driver ?? null;
    this.version = versionOf(plan);
  }

  rows(_db: Db, window: StatWindow): SQL {
    return projectRows(this.plan, window);
  }

  peopleRows(_db: Db, window: StatWindow): SQL | null {
    return projectPeople(this.plan, window);
  }

  first(db: Db): Promise<Date | null> {
    return firstAt(db, this.plan);
  }

  triggerSql(db: Db): TriggerSql {
    return rollupTriggerSql(db, this.plan);
  }
}

/** A fixed window, so the rendered text and the version stay the same between processes. */
const SAMPLE: StatWindow = { from: new Date(0), to: new Date(HOUR_MS) };

/** The first 12 hex characters of the sha256 of the projection SQL and its parameters. */
function versionOf(plan: RollupPlan): string {
  const dialect = new PgDialect();
  const texts = [projectRows(plan, SAMPLE), projectPeople(plan, SAMPLE)].map((q) => {
    if (q === null) return '';
    const rendered = dialect.sqlToQuery(q);
    return `${rendered.sql}\n${JSON.stringify(rendered.params)}`;
  });
  return createHash('sha256').update(texts.join('\n')).digest('hex').slice(0, 12);
}

const identityOf = (t: unknown): TableIdentity | undefined => (t as Partial<Record<typeof LW_TABLE, TableIdentity>>)[LW_TABLE];

/** One table: the same object, or two objects of `table()` and `extend()` with one identity. */
function sameTable(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const [x, y] = [identityOf(a), identityOf(b)];
  return x !== undefined && y !== undefined && x.module === y.module && x.key === y.key;
}

/** Every column and table that `chunk` names, walking nested SQL, aliases and subqueries. */
function walk(chunk: unknown, out: { columns: PgColumn[]; tables: unknown[] }): void {
  if (Array.isArray(chunk)) for (const c of chunk) walk(c, out);
  else if (is(chunk, Column)) out.columns.push(chunk as PgColumn);
  else if (is(chunk, SQL)) walk(chunk.queryChunks, out);
  else if (is(chunk, SQL.Aliased)) walk(chunk.sql, out);
  else if (is(chunk, Subquery)) walk((chunk as unknown as { _: { sql: SQL } })._.sql, out);
  else if (is(chunk, Table) || is(chunk, View)) out.tables.push(chunk);
}

/** The columns that `value` reads. Throws `stats.rollup.foreign` for a column or a table other than `table`. */
function readsOf(key: string, table: PgTable, field: string, value: unknown): PgColumn[] {
  const out = { columns: [] as PgColumn[], tables: [] as unknown[] };
  walk(value, out);
  const foreign = (name: string) =>
    new LaunchwrightError('stats.rollup.foreign', `Rollup "${key}": field "${field}" reads ${name} of another table. A declared rollup reads one table; use defineSource for a join.`, {
      context: { source: key, field, column: name },
    });
  for (const c of out.columns) if (!sameTable(c.table, table)) throw foreign(`column "${getTableName(c.table)}"."${c.name}"`);
  for (const t of out.tables) if (!sameTable(t, table)) throw foreign(`table "${is(t, Table) ? getTableName(t) : 'view'}"`);
  return out.columns;
}

function invalid(key: string, reason: string): LaunchwrightError {
  return new LaunchwrightError('stats.rollup.invalid', `Rollup "${key}": ${reason}.`, { context: { source: key, reason } });
}

function positive(key: string, name: string, value: number | undefined, fallback: number | null): number | null {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) throw invalid(key, `${name} is ${value}; it is a whole number of 1 or more`);
  return value;
}

function checkShape(def: RollupDef<string, string, string>): void {
  const key = def.key;
  if (!SOURCE_KEY.test(key)) throw invalid(key, 'the key is lower case letters, digits, "_" and "-", and starts with a letter');
  const dims = Object.keys(def.dims ?? {});
  const measures = Object.keys(def.measures);
  if (dims.length > 4) throw invalid(key, `it has ${dims.length} dims; a rollup has at most 4`);
  if (measures.length === 0) throw invalid(key, 'it has no measure');
  const clash = dims.find((d) => measures.includes(d));
  if (clash !== undefined) throw invalid(key, `"${clash}" is both a dim and a measure`);
  for (const [fact, p] of Object.entries(def.people ?? {})) {
    const factDims = p.dims ?? [];
    if (factDims.length > 2) throw invalid(key, `fact "${fact}" has ${factDims.length} dims; a fact has at most 2`);
    const unknown = factDims.find((d) => !dims.includes(d));
    if (unknown !== undefined) throw invalid(key, `fact "${fact}" names "${unknown}", which is not a dim of the rollup`);
  }
  if (!/with time zone$/.test(def.at.getSQLType())) throw invalid(key, `"at" is ${def.at.getSQLType()}; it is a timestamp with time zone column`);
}

function primaryKeyOf(key: string, table: PgTable): PgColumn[] {
  const config = getTableConfig(table);
  const single = config.columns.filter((c) => c.primary);
  const columns = single.length > 0 ? single : (config.primaryKeys[0]?.columns ?? []);
  if (columns.length === 0) {
    throw new LaunchwrightError('stats.rollup.key', `Rollup "${key}": table "${getTableName(table)}" has no primary key. The trigger pairs old and new rows by it.`, {
      context: { source: key, table: getTableName(table) },
    });
  }
  return columns;
}

function tenantOf(key: string, table: PgTable, given: PgColumn | undefined): PgColumn {
  const tenant = given ?? (getTableColumns(table) as Record<string, PgColumn>)['tenantId'];
  if (tenant === undefined) {
    throw new LaunchwrightError('stats.rollup.tenant', `Rollup "${key}": table "${getTableName(table)}" has no tenantId column. Name the tenant column with "tenant".`, {
      context: { source: key, table: getTableName(table) },
    });
  }
  return tenant;
}

const asSql = (value: PgColumn | SQL): SQL => (is(value, SQL) ? value : sql`${value}`);

function planOf(table: PgTable, def: RollupDef<string, string, string>): RollupPlan {
  const key = def.key;
  const reads = (field: string, value: unknown) => readsOf(key, table, field, value);
  const tenant = tenantOf(key, table, def.tenant);
  const read = [...reads('tenant', tenant), ...reads('at', def.at), ...reads('where', def.where)];
  const dims = Object.entries(def.dims ?? {}).map(([name, value]) => {
    read.push(...reads(`dims.${name}`, value));
    return { name, value: asSql(value) };
  });
  const measures = Object.entries(def.measures).map(([name, m]) => {
    read.push(...reads(`measures.${name}`, [m.column, m.where]));
    return { name, value: m.column === null ? sql`1` : sql`${m.column}`, where: m.where };
  });
  const dimSql = new Map(dims.map((d) => [d.name, d.value]));
  const facts = Object.entries(def.people ?? {}).map(([name, p]) => {
    read.push(...reads(`people.${name}`, [p.who, p.where]));
    return { name, who: asSql(p.who), where: p.where ?? null, dims: (p.dims ?? []).map((d) => dimSql.get(d) as SQL) };
  });
  const primaryKey = primaryKeyOf(key, table);
  const order = Object.values(getTableColumns(table)).map((c) => c.name);
  const rank = (c: PgColumn) => (order.includes(c.name) ? order.indexOf(c.name) : order.length);
  const unique = [...new Map(read.map((c) => [c.name, c])).values()];
  return {
    key,
    table,
    at: def.at,
    where: def.where ?? null,
    dims,
    measures,
    facts,
    tenant,
    primaryKey,
    reads: unique.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)),
    trailingHours: positive(key, 'trailingHours', def.trailingHours, 2) as number,
  };
}

/**
 * Declares a rollup over `table`. Throws `stats.rollup.invalid` for a bad key or shape,
 * `stats.rollup.foreign` for a column of another table, `stats.rollup.tenant` with no tenant
 * column and `stats.rollup.key` for a table with no primary key.
 */
export function rollupOf<M extends string, D extends string = never, F extends string = never>(table: PgTable, def: RollupDef<M, D, F>): DeclaredRollup<M, D, F> {
  const loose = def as unknown as RollupDef<string, string, string>;
  checkShape(loose);
  positive(def.key, 'backfillDays', def.backfillDays, 7);
  positive(def.key, 'retainedDays', def.retainedDays, null);
  return new DeclaredRollup<M, D, F>(table, planOf(table, loose), def);
}

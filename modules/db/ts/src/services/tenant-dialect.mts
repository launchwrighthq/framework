// The dialect that filters the queries on tenant tables, and the guards of the Drizzle database that uses it.
import type { SQL } from 'drizzle-orm';
import {
  type PgDatabase,
  type PgDeleteConfig,
  PgDialect,
  type PgInsertConfig,
  type PgPreparedQuery,
  type PgQueryResultHKT,
  type PgSelectConfig,
  type PgTable,
  type PgUpdateConfig,
} from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { countSource, filterSources, writeWhere } from './tenant-filter.mts';
import { hasTenantTables, TableNames } from './tenant-names.mts';
import { rawGuard, rawInSelect, rawSources, seal, union } from './tenant-raw.mts';
import { ambientKey, type TenantFallback, trackTenant } from './tenant-render.mts';
import { FILTERS, scanTables } from './tenant-scan.mts';
import { filterInsert, filterSet, withDefaults, writtenValues } from './tenant-write.mts';

type Query = ReturnType<PgDialect['sqlToQuery']>;

/** The `ambientKey` that a rendered query holds. A query on no tenant table has no entry. */
const tenantOfQuery = new WeakMap<object, string>();

/**
 * Adds the tenant to each query on a tenant table. Every builder of the Drizzle database builds its
 * SQL through these methods, in a transaction and in a relational query too. In a process without a
 * tenant table, each method is the one of drizzle.
 */
export class TenantDialect extends PgDialect {
  readonly [FILTERS] = true;

  /** `names` knows the physical names of the tenant tables under the map of the Db. */
  constructor(
    readonly fallback: TenantFallback,
    readonly names: TableNames = new TableNames(),
  ) {
    super();
  }

  override buildSelectQuery(config: PgSelectConfig): SQL {
    if (!hasTenantTables()) return super.buildSelectQuery(config);
    const { table, joins, where } = filterSources(this, { table: config.table, joins: config.joins, where: config.where }, this.fallback);
    const filtered = { ...config, table, ...(joins ? { joins } : {}), ...(where ? { where } : {}) };
    return seal(super.buildSelectQuery(filtered), rawInSelect(this.names, config), this.fallback);
  }

  override buildUpdateSet(table: PgTable, set: PgUpdateConfig['set']): SQL {
    if (!hasTenantTables()) return super.buildUpdateSet(table, set);
    // The set holds the values of the caller and of `$onUpdate()`, and no table of the query.
    const out = super.buildUpdateSet(table, filterSet(table, set, this.fallback));
    return seal(out, scanTables(this.names, [out]), this.fallback);
  }

  override buildUpdateQuery(config: PgUpdateConfig): SQL {
    if (!hasTenantTables()) return super.buildUpdateQuery(config);
    const { table: from, joins, where } = filterSources(this, { table: config.from, joins: config.joins, where: config.where }, this.fallback);
    const raw = union(
      scanTables(this.names, [...(config.withList ?? []), ...config.joins.map((j) => j.on), config.where, ...(config.returning ?? []).map((r) => r.field)]),
      rawSources(this.names, [config.table, config.from, ...config.joins.map((j) => j.table)]),
    );
    const filtered = { ...config, ...(from ? { from } : {}), joins: joins ?? [], where: writeWhere(config.table, where, this.fallback) };
    return seal(super.buildUpdateQuery(filtered), raw, this.fallback);
  }

  override buildDeleteQuery(config: PgDeleteConfig): SQL {
    if (!hasTenantTables()) return super.buildDeleteQuery(config);
    const raw = union(
      scanTables(this.names, [...(config.withList ?? []), config.where, ...(config.returning ?? []).map((r) => r.field)]),
      rawSources(this.names, [config.table]),
    );
    return seal(super.buildDeleteQuery({ ...config, where: writeWhere(config.table, config.where, this.fallback) }), raw, this.fallback);
  }

  override buildInsertQuery(config: PgInsertConfig): SQL {
    if (!hasTenantTables()) return super.buildInsertQuery(config);
    const complete = withDefaults(config);
    const filtered = filterInsert(this, complete, this.fallback);
    const raw = union(
      scanTables(this.names, [...(config.withList ?? []), config.onConflict, ...(config.returning ?? []).map((r) => r.field), ...writtenValues(complete, filtered.config)]),
      rawSources(this.names, [config.table]),
      filtered.raw,
    );
    return seal(super.buildInsertQuery(filtered.config), raw, this.fallback);
  }

  override buildRefreshMaterializedViewQuery(config: Parameters<PgDialect['buildRefreshMaterializedViewQuery']>[0]): SQL {
    if (!hasTenantTables()) return super.buildRefreshMaterializedViewQuery(config);
    return seal(super.buildRefreshMaterializedViewQuery(config), scanTables(this.names, [config.view]), this.fallback);
  }

  override sqlToQuery(query: SQL, invokeSource?: 'indexes'): Query {
    if (!hasTenantTables()) return super.sqlToQuery(query, invokeSource);
    const raw = scanTables(this.names, [query]);
    const { result, tenant } = trackTenant(() => {
      // The guard renders to no text, and throws here when the frame does not allow raw SQL.
      if (raw.size > 0) super.sqlToQuery(rawGuard(raw, this.fallback));
      return super.sqlToQuery(query, invokeSource);
    });
    if (tenant !== undefined) tenantOfQuery.set(result, tenant);
    return result;
  }
}

function preparedError(message: string): LaunchwrightError {
  return new LaunchwrightError('db.tenant.prepared', message);
}

/** The parts of a drizzle session that the guard wraps. Drizzle leaves most of them out of its types. */
interface Session {
  prepareQuery(query: Query, fields: unknown, name: string | undefined, ...rest: unknown[]): PgPreparedQuery<never>;
  transaction(fn: (tx: AnyDatabase) => Promise<unknown>, config?: unknown): Promise<unknown>;
}

type AnyDatabase = PgDatabase<PgQueryResultHKT, Record<string, never>>;

interface Internals {
  dialect: PgDialect;
  session: Session;
}

/** The sessions and the databases that are guarded already. */
const guarded = new WeakSet<object>();

/** `prepared`, whose run throws when the ambient tenant is not the one that its SQL holds. */
function forTenant(prepared: PgPreparedQuery<never>, tenant: string, fallback: TenantFallback): PgPreparedQuery<never> {
  const target = prepared as unknown as Record<'execute' | 'all', (...args: unknown[]) => Promise<unknown>>;
  for (const method of ['execute', 'all'] as const) {
    const run = target[method];
    target[method] = async (...args) => {
      if (ambientKey(fallback) !== tenant) throw preparedError('A prepared query on a tenant table ran in another tenant than the one that prepared it. Build the query again in each tenant.');
      return run.apply(prepared, args);
    };
  }
  return prepared;
}

function guardSession(session: Session, fallback: TenantFallback): void {
  if (guarded.has(session)) return;
  guarded.add(session);
  const { prepareQuery, transaction } = session;
  session.prepareQuery = (query, fields, name, ...rest) => {
    const tenant = tenantOfQuery.get(query);
    if (tenant !== undefined && name !== undefined) {
      throw preparedError(`The prepared statement "${name}" reads a tenant table, and Postgres would keep the tenant of its first use. Run the query without prepare(name).`);
    }
    const prepared = prepareQuery.call(session, query, fields, name, ...rest);
    return tenant === undefined ? prepared : forTenant(prepared, tenant, fallback);
  };
  session.transaction = (fn, config) => transaction.call(session, (tx) => fn(guardOrm(tx)), config);
}

/**
 * Guards a Drizzle database with a `TenantDialect`, and each transaction and savepoint of it:
 * `$count` counts filtered rows, and a prepared query of one tenant never runs in another one. Any
 * other database stays as it is.
 */
export function guardOrm<O extends AnyDatabase>(orm: O): O {
  const { dialect, session } = orm as unknown as Internals;
  if (!(dialect instanceof TenantDialect) || guarded.has(orm)) return orm;
  guarded.add(orm);
  guardSession(session, dialect.fallback);
  const count = orm.$count.bind(orm);
  const transaction = orm.transaction.bind(orm);
  orm.$count = (source, filters) => count(countSource(dialect, source, dialect.fallback), filters);
  orm.transaction = (fn, config) => transaction((tx) => fn(guardOrm(tx)), config);
  return orm;
}

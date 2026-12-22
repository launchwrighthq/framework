// The Drizzle database of a Db, built with a dialect that names the tables under the Db's map.
import type { PGlite } from '@electric-sql/pglite';
import { NodePgDatabase, NodePgDriver } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgDialect, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { PgliteDatabase, PgliteDriver } from 'drizzle-orm/pglite';
import type pg from 'pg';
import { type TableMap, tableRenames } from './names.mts';
import { renderWith } from './render-map.mts';
import { guardOrm, TenantDialect } from './tenant-dialect.mts';
import { TableNames } from './tenant-names.mts';
import type { TenantFallback } from './tenant-render.mts';

export type AnyOrm = PgDatabase<PgQueryResultHKT, Record<string, never>>;

/**
 * The dialect of a Db. Drizzle quotes every identifier through `escapeName`, a table name in a
 * `from`, a join, a column reference and `sql.identifier()` too. So this dialect gives a renamed
 * table its name under the map. Drizzle passes `escapeName` unbound: the method reads `renames`
 * from the closure, never `this`. `fallback` is the tenant outside a bound frame.
 */
export function mapDialect(map: TableMap, fallback?: TenantFallback): PgDialect {
  const renames = tableRenames(map);
  if (renames.size === 0) return new TenantDialect(fallback);
  class MapDialect extends TenantDialect {
    override escapeName(name: string): string {
      return super.escapeName(renames.get(name) ?? name);
    }
  }
  return new MapDialect(fallback, new TableNames(map, renames));
}

/**
 * The dialect of a Db with `renameBy: 'identity'`. Each build method and the render run under the
 * map of the Db (`renderWith`), so only a table of `table()` gets its name under the map. Another
 * table and each identifier keep their text, also when they equal the default name of a renamed
 * table. Drizzle builds the FROM and JOIN names of a table in the build methods, so the
 * render alone is not enough.
 */
class IdentityDialect extends TenantDialect {
  constructor(
    readonly tableMap: TableMap,
    fallback: TenantFallback,
  ) {
    super(fallback, new TableNames(tableMap));
  }
}

const dialectMethods = TenantDialect.prototype as unknown as Record<string, unknown>;
for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(TenantDialect.prototype))) {
  const method = dialectMethods[name];
  if (typeof method !== 'function' || !(name.startsWith('build') || name === 'sqlToQuery')) continue;
  const run = method as (this: PgDialect, ...args: unknown[]) => unknown;
  Object.defineProperty(IdentityDialect.prototype, name, {
    value(this: IdentityDialect, ...args: unknown[]): unknown {
      return renderWith(this.tableMap, () => run.apply(this, args));
    },
    writable: true,
    configurable: true,
  });
}

/** The dialect of a Db with `renameBy: 'identity'` and the table map `map`. */
export function identityDialect(map: TableMap, fallback?: TenantFallback): PgDialect {
  return Object.keys(map).length === 0 ? new TenantDialect(fallback) : new IdentityDialect(map, fallback);
}

/**
 * A Drizzle database over node-postgres with `dialect`, built as `drizzle()` builds it.
 * `$client` keeps the shape of `drizzle()` for code that has not moved to `db.listen()` and `db.reserve()`.
 */
export function pgOrm(client: pg.Pool | pg.PoolClient | pg.Client, dialect: PgDialect): AnyOrm {
  const orm = new NodePgDatabase(dialect, new NodePgDriver(client, dialect).createSession(undefined), undefined);
  return guardOrm(Object.assign(orm, { $client: client }) as unknown as AnyOrm);
}

/** A Drizzle database over PGlite with `dialect`, built as `drizzle()` builds it. */
export function pgliteOrm(client: PGlite, dialect: PgDialect): AnyOrm {
  const orm = new PgliteDatabase(dialect, new PgliteDriver(client, dialect).createSession(undefined), undefined);
  return guardOrm(Object.assign(orm, { $client: client }) as unknown as AnyOrm);
}

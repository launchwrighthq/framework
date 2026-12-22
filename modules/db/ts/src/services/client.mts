// The database client: Drizzle over node-postgres or PGlite, behind one `Db` type.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { PgDialect } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { type Clock, jsonLogger, LaunchwrightError, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import { checkChannel, errorOf, listenPg, listenPglite, type Unlisten } from './listen.mts';
import { memoryPglite } from './memory-pglite.mts';
import { checkSchemaName, checkTableMap, DEFAULT_SCHEMA, type RenameBy, resolveTableName, type TableMap, tableRenames } from './names.mts';
import { type AnyOrm, identityDialect, mapDialect, pgliteOrm, pgOrm } from './orm.mts';
import { DEFAULT_TENANT_ID } from './tenant.mts';
import { keepTenant, withoutTenant } from './tenant-context.mts';
import { fallbackOf, type TenantFallback } from './tenant-render.mts';
import { type DbVitalsSink, observePglite, observePool, vitalsSource, watchDbVitals } from './vitals.mts';
import { DELETE_CHUNK, PG_TIMEOUT_DEFAULTS } from '../config.mts';

export type DbDriver = 'pg' | 'pglite';

/**
 * The database: the query API of a Drizzle `NodePgDatabase`, plus the driver name, a transaction
 * that gives a `Db`, and `close()`.
 *
 * `Db` wraps Drizzle and does not extend its class: Drizzle's `transaction()` gives a
 * `PgTransaction`, and a callback that takes a `Db` cannot override it. `orm` is the Drizzle
 * database (or transaction) itself, for the API that `Db` does not repeat.
 * With PGlite, `execute()` gives PGlite results. Both drivers give `rows`.
 */
export interface Db extends Omit<NodePgDatabase, '_' | 'query' | 'transaction'> {
  readonly dialect: DbDriver;
  readonly orm: NodePgDatabase;
  /** The table map of this Db (`tables` of `openDb`), else the empty map. Its queries name each table under it. */
  readonly tables: TableMap;
  /** How the queries of this Db apply `tables` (`renameBy` of `openDb`). Default `name`. */
  readonly renameBy: RenameBy;
  /** The Postgres schema of this Db: the `search_path` of each connection. Default `public`. */
  readonly schema: string;
  /** The rows of one delete statement of `deleteInChunks` and `purgeSoftDeleted` (`db.deleteChunk`). */
  readonly deleteChunk: number;
  /** The physical name of a table under the map of this Db, for SQL that you write by hand. */
  tableName(module: string, key: string): string;
  /** Runs `fn` in a transaction. A nested call opens a savepoint. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  /**
   * Runs `fn` after the outermost transaction of this Db commits, in the order of the calls. A
   * rollback drops it, and so does the rollback of the savepoint that holds the call. Outside a
   * transaction, runs `fn` at once and throws its error. After a commit, every callback runs, and
   * a failed one makes `transaction()` throw `db.after_commit` with the failure as cause. The rows
   * stay committed.
   */
  afterCommit(fn: () => Promise<void> | void): Promise<void>;
  /**
   * Runs `fn` on one connection of the pool, held until `fn` ends, for work that a session holds:
   * a session advisory lock, or `SET` without `LOCAL`. With PGlite, a single client or inside a
   * transaction, `fn` gets this Db. A connection that fails while held is not put back in the pool.
   */
  connection<T>(fn: (conn: Db) => Promise<T>): Promise<T>;
  /**
   * Takes one connection of the pool until `release()`, for a session that outlives one call, such
   * as a leader lock. With PGlite, a single client or inside a transaction, it gives this Db.
   */
  reserve(): Promise<ReservedConnection>;
  /**
   * Runs LISTEN on `channel` and calls `onNotify` with the payload of each NOTIFY. With `pg`, one
   * pool connection stays held until the returned function runs UNLISTEN. `onLost` runs when that
   * connection fails; listen again to go on. With PGlite, only a NOTIFY of the same instance
   * arrives. Throws `db.listen.channel` for a bad name, `db.listen.scope` in a transaction or on a
   * held connection, and `db.listen` when LISTEN fails.
   */
  listen(channel: string, onNotify: (payload: string) => void, onLost?: (error: Error) => void): Promise<Unlisten>;
  /** Closes the pool or the PGlite instance. A second call does nothing. Throws inside a transaction. */
  close(): Promise<void>;
}

/**
 * The executor option of a service method that writes. With `tx`, the method runs its statements
 * in that transaction (a nested `transaction()` opens a savepoint), so a rollback of the caller
 * removes its rows. Without it, the method opens its own transaction or statement.
 */
export interface WriteOptions {
  tx?: Db | undefined;
}

/** One connection that `reserve()` holds. */
export interface ReservedConnection {
  /** A Db on this connection only. Its `close()` throws `db.close.connection`. */
  readonly db: Db;
  /** The error of the connection after it failed, else undefined. */
  readonly lost: Error | undefined;
  /** Gives the connection back. With an error, or after it failed, the pool drops it. A second call does nothing. */
  release(error?: Error): void;
}

export interface DbOptions {
  driver: DbDriver;
  /** The Postgres URL. Required for `pg`. */
  url?: string | undefined;
  /** The PGlite data folder. An in-memory database when absent. */
  dataDir?: string | undefined;
  /**
   * The table map of this Db. Its queries name each table under this map only, so two apps with
   * two maps can run in one process. Absent: every table keeps its default name.
   */
  tables?: TableMap | undefined;
  /**
   * How the queries of this Db apply `tables`. `name` (default): each identifier that is the
   * default name of a renamed table, also a column, an alias, the text of `sql.identifier()` and a
   * table that `table()` did not make. `identity`: only the tables that `table()` made. Hand-written
   * SQL then names a framework table by its table object or by `db.tableName()`.
   */
  renameBy?: RenameBy | undefined;
  /**
   * The Postgres schema of the tables. Each connection gets it as its only `search_path`, so an
   * unqualified name (every generated migration and every query) reads and writes in it. `migrate()`
   * creates it. Default `public`, which keeps the server's `search_path`. A bad name throws
   * `db.schema.name`.
   */
  schema?: string | undefined;
  /** The rows of one delete statement of `deleteInChunks` and `purgeSoftDeleted`. Default `DELETE_CHUNK`. */
  deleteChunk?: number | undefined;
  /**
   * True: a query on a tenant table outside a bound tenant takes `DEFAULT_TENANT_ID`. False: it
   * throws `db.tenant.missing`. Absent: it takes the default tenant of the app around the query.
   */
  defaultTenant?: boolean | undefined;
  /** The pool of the `pg` driver. Absent fields keep the node-postgres defaults. */
  pool?: PoolSettings | undefined;
  /** Session settings of each `pg` connection. Absent fields keep the server defaults. */
  session?: SessionSettings | undefined;
  /** TLS of the `pg` driver. When set, it replaces the TLS parameters of the URL. */
  ssl?: SslSettings | undefined;
  /** The logger of pool errors. Default: `jsonLogger()`. */
  log?: Logger | undefined;
  /** Takes the SQL time, the checkout wait and the pool gauges. Absent: nothing is noted until `watchDbVitals`. */
  vitals?: DbVitalsSink | undefined;
  /** The time source of `vitals`. Default: `systemClock`. */
  clock?: Clock | undefined;
}

/** The pool of the `pg` driver (config `db.pool`). */
export interface PoolSettings {
  /** The most connections. node-postgres default: 10. */
  max?: number | undefined;
  /** The connections that the pool keeps open when idle. */
  min?: number | undefined;
  /** An idle connection closes after this time. node-postgres default: 10 s. */
  idleTimeoutMs?: number | undefined;
  /**
   * A new connection, or the wait for a free one, that takes longer fails with `db.pool.timeout`.
   * `openDb` sends 5 s when it is absent.
   */
  connectTimeoutMs?: number | undefined;
  /** TCP keep-alive on each connection, so a dead peer is found. */
  keepAlive?: boolean | undefined;
  /** The idle time before the first keep-alive probe. */
  keepAliveDelayMs?: number | undefined;
}

/** The session settings of each `pg` connection (config `db.session`), sent as `-c` options. */
export interface SessionSettings {
  /** `statement_timeout`: a statement that runs longer is cancelled (SQLSTATE 57014). */
  statementTimeoutMs?: number | undefined;
  /** `lock_timeout`: a lock wait that lasts longer fails (SQLSTATE 55P03). */
  lockTimeoutMs?: number | undefined;
  /** `idle_in_transaction_session_timeout`: a transaction left open longer ends its session. */
  idleInTransactionTimeoutMs?: number | undefined;
  /** `application_name`, which `pg_stat_activity` shows. */
  applicationName?: string | undefined;
}

/** TLS of the `pg` driver (config `db.ssl`). */
export interface SslSettings {
  /** Check the server certificate against `ca` or the system roots. */
  verify: boolean;
  /** A PEM certificate authority for the check. */
  ca?: string | undefined;
}

/** The URL parameters that `db.ssl` replaces. */
const SSL_PARAMS = ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl'];

/** What a Db runs on: the source of `listen()` and `reserve()`. */
type Source =
  | { kind: 'pool'; pool: pg.Pool }
  | { kind: 'client'; client: pg.Client }
  | { kind: 'pglite'; client: PGlite }
  | { kind: 'scoped'; scope: 'transaction' | 'held connection' };

/** The parts that a Db shares with its transactions and held connections. */
interface DbContext {
  readonly driver: DbDriver;
  readonly map: TableMap;
  readonly renameBy: RenameBy;
  readonly schema: string;
  readonly deleteChunk: number;
  /** The Drizzle dialect that names each table under `map`. */
  readonly sqlDialect: PgDialect;
}

function refuseClose(code: string, message: string): () => Promise<void> {
  return () => Promise.reject(new LaunchwrightError(code, message));
}

/** Holds one client of `pool` until `release()`. */
async function reservePool(pool: pg.Pool, ctx: DbContext): Promise<ReservedConnection> {
  const client = await pool.connect();
  let lost: Error | undefined;
  let released = false;
  // A client out of the pool has no error listener of the pool, so it gets one here.
  const onError = (err: Error): void => {
    lost ??= err;
  };
  client.on('error', onError);
  const closeHeld = refuseClose('db.close.connection', 'close() is not allowed on a held connection. Release the connection instead.');
  const db = wrap(pgOrm(client, ctx.sqlDialect), ctx, { kind: 'scoped', scope: 'held connection' }, closeHeld);
  return {
    db,
    get lost() {
      return lost;
    },
    release(error?: Error) {
      if (released) return;
      released = true;
      client.off('error', onError);
      client.release(error ?? lost);
    },
  };
}

async function listenOn(source: Source, channel: string, onNotify: (payload: string) => void, onLost: (error: Error) => void): Promise<Unlisten> {
  checkChannel(channel);
  switch (source.kind) {
    case 'pglite':
      return listenPglite(source.client, channel, onNotify);
    case 'client':
      return listenPg(source.client, () => undefined, channel, onNotify, onLost);
    case 'pool': {
      const client = await source.pool.connect();
      return listenPg(client, (error) => client.release(error), channel, onNotify, onLost);
    }
    case 'scoped':
      throw new LaunchwrightError('db.listen.scope', `listen() is not allowed on a ${source.scope}. Call it on the Db that opened it.`, { context: { channel } });
  }
}

type AfterCommit = () => Promise<void> | void;

/** Runs the after-commit callbacks of one committed transaction. Throws `db.after_commit` when any failed. */
async function runAfterCommit(callbacks: AfterCommit[]): Promise<void> {
  const errors: unknown[] = [];
  for (const fn of callbacks) {
    try {
      await fn();
    } catch (err) {
      errors.push(err);
    }
  }
  if (errors.length > 0) {
    throw new LaunchwrightError('db.after_commit', `The transaction committed, but ${errors.length} after-commit callback(s) failed: ${errors.map(messageOf).join('; ')}`, {
      cause: errors.length === 1 ? errors[0] : new AggregateError(errors),
    });
  }
}

/**
 * `pending` holds the after-commit callbacks of the transaction that this Db is, and is undefined
 * outside a transaction.
 */
function wrap(orm: AnyOrm, ctx: DbContext, source: Source, close: () => Promise<void>, pending?: AfterCommit[]): Db {
  const o = orm as unknown as NodePgDatabase;
  const self = (): Db => db as unknown as Db;
  const db = {
    dialect: ctx.driver,
    schema: ctx.schema,
    deleteChunk: ctx.deleteChunk,
    orm: o,
    tables: ctx.map,
    renameBy: ctx.renameBy,
    tableName(module: string, key: string): string {
      return resolveTableName(module, key, ctx.map);
    },
    $with: o.$with.bind(o),
    $count: o.$count.bind(o),
    with: o.with.bind(o),
    select: o.select.bind(o),
    selectDistinct: o.selectDistinct.bind(o),
    selectDistinctOn: o.selectDistinctOn.bind(o),
    insert: o.insert.bind(o),
    update: o.update.bind(o),
    delete: o.delete.bind(o),
    refreshMaterializedView: o.refreshMaterializedView.bind(o),
    execute: o.execute.bind(o),
    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      const closeTx = refuseClose('db.close.transaction', 'close() is not allowed inside a transaction. Close the Db that opened it.');
      const own: AfterCommit[] = [];
      const out = await orm.transaction((tx) => fn(wrap(tx as unknown as AnyOrm, ctx, { kind: 'scoped', scope: 'transaction' }, closeTx, own)));
      // A released savepoint hands its callbacks to the transaction around it.
      if (pending) pending.push(...own);
      else await runAfterCommit(own);
      return out;
    },
    async afterCommit(fn: AfterCommit): Promise<void> {
      if (pending) pending.push(keepTenant(fn));
      else await fn();
    },
    reserve(): Promise<ReservedConnection> {
      if (source.kind === 'pool') return reservePool(source.pool, ctx);
      return Promise.resolve({ db: self(), lost: undefined, release: () => undefined });
    },
    async connection<T>(fn: (conn: Db) => Promise<T>): Promise<T> {
      const held = await self().reserve();
      try {
        return await fn(held.db);
      } catch (err) {
        // A failed statement can leave the session in any state, so the pool drops that client.
        held.release(errorOf(err));
        throw err;
      } finally {
        held.release();
      }
    },
    listen(channel: string, onNotify: (payload: string) => void, onLost: (error: Error) => void = () => undefined): Promise<Unlisten> {
      // A notification can arrive on a connection that a request of one tenant opened.
      return listenOn(source, channel, withoutTenant(onNotify), withoutTenant(onLost));
    },
    close,
  };
  // `bind` keeps only the last overload of select() and its siblings; the runtime functions are the same.
  return db as unknown as Db;
}

/**
 * A view of the transaction `tx` that acts as the outermost scope for `afterCommit`: its own
 * `afterCommit` runs at once, and a `transaction()` on it runs its callbacks when its savepoint
 * is released. The test database runs each test in a transaction that never commits, so a
 * savepoint of a test acts there as a transaction does in production.
 */
export function outermostView(tx: Db): Db {
  const closeTx = refuseClose('db.close.transaction', 'close() is not allowed inside a transaction. Close the Db that opened it.');
  return wrap(tx.orm as unknown as AnyOrm, contextOf(tx.dialect, tx.tables, tx.schema, tx.deleteChunk, tx.renameBy, fallbackOf(tx)), { kind: 'scoped', scope: 'transaction' }, closeTx);
}

function once(fn: () => Promise<void>): () => Promise<void> {
  let done: Promise<void> | undefined;
  return () => (done ??= fn());
}

function contextOf(driver: DbDriver, map: TableMap, schema: string, deleteChunk: number = DELETE_CHUNK, renameBy: RenameBy = 'name', fallback?: TenantFallback): DbContext {
  // Both ways refuse a chained map with `db.table.chain`, so a project can switch between them.
  tableRenames(map);
  return { driver, map, renameBy, schema, deleteChunk, sqlDialect: renameBy === 'identity' ? identityDialect(map, fallback) : mapDialect(map, fallback) };
}

/**
 * A Db over a PGlite instance, under `map` when given, applied as `renameBy` says. `close()` closes
 * the instance. `schema` names the `search_path` that the instance started with.
 */
export function pgliteDb(client: PGlite, map: TableMap = {}, schema: string = DEFAULT_SCHEMA, renameBy: RenameBy = 'name'): Db {
  return pgliteDbIn(client, contextOf('pglite', map, schema, DELETE_CHUNK, renameBy));
}

function pgliteDbIn(client: PGlite, ctx: DbContext): Db {
  return wrap(pgliteOrm(client, ctx.sqlDialect), ctx, { kind: 'pglite', client }, once(() => client.close()));
}

/**
 * A Db over one connected node-postgres client: no pool and no idle timer. `close()` ends the
 * client. Its queries name each table under `map`, applied as `renameBy` says.
 */
export function pgClientDb(client: pg.Client, map: TableMap = {}, renameBy: RenameBy = 'name'): Db {
  const ctx = contextOf('pg', map, DEFAULT_SCHEMA, DELETE_CHUNK, renameBy);
  return wrap(pgOrm(client, ctx.sqlDialect), ctx, { kind: 'client', client }, once(() => client.end()));
}

/**
 * `dataDir` after its parent folder exists. PGlite makes the data folder itself, and not its
 * parents. A `scheme://` folder is left to PGlite.
 */
function pgliteDataDir(dataDir: string): string {
  if (dataDir.includes('://')) return dataDir;
  const parent = dirname(resolve(dataDir));
  try {
    mkdirSync(parent, { recursive: true });
  } catch (cause) {
    throw new LaunchwrightError('db.data_dir', `Cannot make the folder ${parent} of the PGlite data folder ${dataDir}.`, { cause, context: { key: 'dataDir', parent } });
  }
  return dataDir;
}

/**
 * Opens a Db without a round trip. The first query waits for PGlite to start. With `tables`, the Db
 * names each table under that map. A bad name in it throws `db.table.name`, and a new name that is
 * the default name of another renamed table throws `db.table.chain`. With `schema`, each connection
 * starts with `search_path` set to it.
 */
export function openDb(opts: DbOptions): Db {
  const map = checkTableMap(opts.tables ?? {});
  const schema = checkSchemaName(opts.schema ?? DEFAULT_SCHEMA);
  const fallback = opts.defaultTenant === undefined ? undefined : opts.defaultTenant ? DEFAULT_TENANT_ID : null;
  const searchPath = schema === DEFAULT_SCHEMA ? [] : ['-c', `search_path=${schema}`];
  if (opts.driver === 'pglite') {
    // The map is checked before PGlite starts, so a bad map opens nothing.
    const ctx = contextOf('pglite', map, schema, opts.deleteChunk, opts.renameBy, fallback);
    const startParams = searchPath.length === 0 ? {} : { startParams: [...PGlite.defaultStartParams, ...searchPath] };
    const client = opts.dataDir ? new PGlite({ dataDir: pgliteDataDir(opts.dataDir), ...startParams }) : memoryPglite(startParams);
    return withVitals(pgliteDbIn(client, ctx), opts, (sink, clock) => observePglite(client, sink, clock));
  }
  if (opts.driver !== 'pg') {
    throw new LaunchwrightError('db.driver', `Unknown db driver "${String(opts.driver)}". Use "pg" or "pglite".`, { context: { key: 'driver' } });
  }
  if (!opts.url) {
    throw new LaunchwrightError('db.url', 'The pg driver needs a url.', { context: { key: 'url' } });
  }
  const ctx = contextOf('pg', map, schema, opts.deleteChunk, opts.renameBy, fallback);
  const settings = withTimeoutDefaults(opts);
  const pool = new pg.Pool(pgPoolConfig(opts.url, searchPath, settings));
  logPoolErrors(pool, opts.log ?? jsonLogger());
  poolTimeoutErrors(pool, settings.pool.connectTimeoutMs);
  const db = wrap(pgOrm(pool, ctx.sqlDialect), ctx, { kind: 'pool', pool }, once(() => pool.end()));
  return withVitals(db, opts, (sink, clock) => observePool(pool, sink, clock));
}

/** `db`, with `watch` as the start of its vitals, started now when `opts.vitals` is set. */
function withVitals(db: Db, opts: DbOptions, watch: (sink: DbVitalsSink, clock: Clock) => void): Db {
  vitalsSource(db, watch);
  if (opts.vitals !== undefined) watchDbVitals(db, opts.vitals, opts.clock ?? systemClock);
  return db;
}

/**
 * Logs the `error` event of `pool`. An idle client that loses its connection (a network fault, a
 * managed Postgres failover) makes the pool emit `error`. Without a listener, Node ends the
 * process. The pool drops that client and opens a new one at the next query.
 */
export function logPoolErrors(pool: pg.Pool, log: Logger): void {
  pool.on('error', (err) => {
    const code = (err as { code?: unknown }).code;
    log.error('db.pool.error', { error: err.message, ...(typeof code === 'string' ? { code } : {}) });
  });
}

/** `settings` with each timeout of `PG_TIMEOUT_DEFAULTS` that `pool` and `session` do not set. */
export function withTimeoutDefaults<T extends Pick<DbOptions, 'pool' | 'session'>>(
  settings: T,
): T & { pool: PoolSettings & { connectTimeoutMs: number }; session: SessionSettings } {
  const { pool, session } = settings;
  return {
    ...settings,
    pool: { ...pool, connectTimeoutMs: pool?.connectTimeoutMs ?? PG_TIMEOUT_DEFAULTS.connectTimeoutMs },
    session: {
      ...session,
      statementTimeoutMs: session?.statementTimeoutMs ?? PG_TIMEOUT_DEFAULTS.statementTimeoutMs,
      idleInTransactionTimeoutMs: session?.idleInTransactionTimeoutMs ?? PG_TIMEOUT_DEFAULTS.idleInTransactionTimeoutMs,
    },
  };
}

/** The messages of pg-pool for a connect or a checkout past `connectionTimeoutMillis`. */
const POOL_TIMEOUT = /^(timeout exceeded when trying to connect|Connection terminated due to connection timeout)$/;

/** `err` as `db.pool.timeout` when pg-pool gave up the wait for a connection, else `err`. */
export function poolTimeoutError(err: unknown, connectTimeoutMs: number | undefined): unknown {
  if (!(err instanceof Error) || !POOL_TIMEOUT.test(err.message)) return err;
  return new LaunchwrightError('db.pool.timeout', `No database connection within ${connectTimeoutMs ?? '?'} ms (config db.pool.connectTimeoutMs): the pool is full or the server does not answer`, {
    cause: err,
    context: { key: 'db.pool.connectTimeoutMs', ...(connectTimeoutMs !== undefined ? { connectTimeoutMs } : {}) },
  });
}

type ConnectCallback = (err: Error | undefined, client: pg.PoolClient | undefined, done: (release?: unknown) => void) => void;

/**
 * Makes each `connect()` of `pool`, also the one inside `pool.query`, fail with `db.pool.timeout`
 * when it waits past the connect timeout.
 */
export function poolTimeoutErrors(pool: pg.Pool, connectTimeoutMs: number | undefined): void {
  const connect = pool.connect.bind(pool) as (cb?: ConnectCallback) => Promise<pg.PoolClient> | undefined;
  const mapped = (cb?: ConnectCallback): Promise<pg.PoolClient> | undefined => {
    if (cb) return connect((err, client, done) => cb(err === undefined ? err : (poolTimeoutError(err, connectTimeoutMs) as Error), client, done));
    return connect()?.catch((err: unknown) => {
      throw poolTimeoutError(err, connectTimeoutMs);
    });
  };
  pool.connect = mapped as typeof pool.connect;
}

/** The `-c` options of the session settings. */
function sessionOptions(session: SessionSettings | undefined): string[] {
  if (session === undefined) return [];
  const out: string[] = [];
  if (session.statementTimeoutMs !== undefined) out.push('-c', `statement_timeout=${session.statementTimeoutMs}`);
  if (session.lockTimeoutMs !== undefined) out.push('-c', `lock_timeout=${session.lockTimeoutMs}`);
  if (session.idleInTransactionTimeoutMs !== undefined) out.push('-c', `idle_in_transaction_session_timeout=${session.idleInTransactionTimeoutMs}`);
  return out;
}

/**
 * The pool config of `url`: the `-c search_path=...` of a schema, the session settings, the pool
 * settings and TLS. pg lets the options of the URL win over the options of the config, so all go
 * into the config, the URL options first. With `ssl`, the TLS parameters of the URL are removed,
 * because pg would let them win too.
 */
export function pgPoolConfig(url: string, searchPath: string[], settings: Pick<DbOptions, 'pool' | 'session' | 'ssl'> = {}): pg.PoolConfig {
  const options = [...sessionOptions(settings.session), ...searchPath];
  const parsed = new URL(url);
  let changed = false;
  const out: pg.PoolConfig = {};
  if (options.length > 0) {
    const own = parsed.searchParams.get('options');
    parsed.searchParams.delete('options');
    changed = true;
    out.options = [...(own ? [own] : []), ...options].join(' ');
  }
  if (settings.ssl !== undefined) {
    for (const name of SSL_PARAMS) {
      if (!parsed.searchParams.has(name)) continue;
      parsed.searchParams.delete(name);
      changed = true;
    }
    out.ssl = { rejectUnauthorized: settings.ssl.verify, ...(settings.ssl.ca !== undefined ? { ca: settings.ssl.ca } : {}) };
  }
  const p = settings.pool;
  if (p?.max !== undefined) out.max = p.max;
  if (p?.min !== undefined) out.min = p.min;
  if (p?.idleTimeoutMs !== undefined) out.idleTimeoutMillis = p.idleTimeoutMs;
  if (p?.connectTimeoutMs !== undefined) out.connectionTimeoutMillis = p.connectTimeoutMs;
  if (p?.keepAlive !== undefined) out.keepAlive = p.keepAlive;
  if (p?.keepAliveDelayMs !== undefined) out.keepAliveInitialDelayMillis = p.keepAliveDelayMs;
  if (settings.session?.applicationName !== undefined) out.application_name = settings.session.applicationName;
  return { connectionString: changed ? parsed.toString() : url, ...out };
}

/** Opens a Db and runs `select 1`, so a bad URL or data folder fails here. */
export async function createDb(opts: DbOptions): Promise<Db> {
  const db = openDb(opts);
  try {
    await db.execute(sql`select 1`);
  } catch (cause) {
    await db.close();
    throw new LaunchwrightError('db.connect', `Cannot connect to the database (${opts.driver}): ${messageOf(cause)}`, {
      cause,
      context: { driver: opts.driver, key: opts.driver === 'pg' ? 'url' : 'dataDir' },
    });
  }
  return db;
}

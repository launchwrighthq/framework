// The vitals of a Db: the time of each SQL statement, the wait for a pool connection and the gauges
// of the pool, noted on a `DbVitalsSink` such as the vitals line of `observe`. The client methods
// are wrapped per instance, when the Db opens (`openDb` option `vitals`) or later (`watchDbVitals`).
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type pg from 'pg';
import type { Db } from './client.mts';

/** The role of a database connection. */
export type VitalsRole = 'primary' | 'replica';

/** The family of a SQL statement, from its first keyword. */
export type VitalsSqlFamily = 'select' | 'insert' | 'update' | 'delete' | 'other';

/** The live gauges of a connection pool, read when the vitals line is written. */
export interface VitalsPoolGauge {
  total: number;
  idle: number;
  waiting: number;
}

/** What a Db notes: the SQL time, the checkout wait and the pool gauges. */
export interface DbVitalsSink {
  noteSql(role: VitalsRole, family: VitalsSqlFamily, ms: number): void;
  noteCheckoutWait(role: VitalsRole, ms: number): void;
  registerPool(role: VitalsRole, reader: () => VitalsPoolGauge): void;
}

type Watch = (sink: DbVitalsSink, clock: Clock) => void;

/** How each Db of `openDb` starts its vitals, and the Dbs that have started. */
const watches = new WeakMap<Db, Watch>();
const watched = new WeakSet<Db>();

/** Records how `db` starts its vitals. `openDb` calls it. */
export function vitalsSource(db: Db, watch: Watch): void {
  watches.set(db, watch);
}

/**
 * Notes the vitals of `db` on `sink` from now on. Throws `db.vitals.source` for a Db that `openDb`
 * did not open (a transaction, a reserved connection or a single client), and `db.vitals.twice`
 * for a Db whose vitals have started.
 */
export function watchDbVitals(db: Db, sink: DbVitalsSink, clock: Clock = systemClock): void {
  const watch = watches.get(db);
  if (watch === undefined) {
    throw new LaunchwrightError('db.vitals.source', 'watchDbVitals needs a Db that openDb opened: a transaction or a single client has no pool to watch.');
  }
  if (watched.has(db)) throw new LaunchwrightError('db.vitals.twice', 'The vitals of this Db have started already. Watch a Db once.');
  watched.add(db);
  watch(sink, clock);
}

const FAMILIES: ReadonlySet<string> = new Set(['select', 'insert', 'update', 'delete']);

/** The family of a statement from its first keyword. A `WITH` query and DDL count as `other`. */
export function sqlFamily(text: string): VitalsSqlFamily {
  const word = /^\s*([a-z]+)/i.exec(text)?.[1]?.toLowerCase();
  return word !== undefined && FAMILIES.has(word) ? (word as VitalsSqlFamily) : 'other';
}

/** The SQL text of a query argument: a string, or a query config with `text` or `sql`. */
function queryText(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (typeof arg !== 'object' || arg === null) return '';
  const { text, sql } = arg as { text?: unknown; sql?: unknown };
  if (typeof text === 'string') return text;
  return typeof sql === 'string' ? sql : '';
}

type AnyFn = (...args: unknown[]) => unknown;

/**
 * `fn` with a timer: `done(args, ms)` runs when the call ends. The end is the callback in the last
 * argument when there is one, else the settle of the returned promise. A rejection still reaches
 * the caller of `fn`. A result that is neither (a pg `Submittable`) is not timed.
 */
function timed(fn: AnyFn, clock: Clock, done: (args: unknown[], ms: number) => void): AnyFn {
  return (...args: unknown[]): unknown => {
    const started = clock.now();
    const last = args.length - 1;
    const cb = args[last];
    if (typeof cb === 'function') {
      args[last] = (...result: unknown[]): unknown => {
        done(args, clock.now() - started);
        return (cb as AnyFn)(...result);
      };
      return fn(...args);
    }
    const out = fn(...args);
    if (typeof (out as { then?: unknown } | undefined)?.then === 'function') {
      const end = (): void => done(args, clock.now() - started);
      void (out as Promise<unknown>).then(end, end);
    }
    return out;
  };
}

/** A `query` method that notes each statement on `sink` under `role`. */
function timedQuery(query: AnyFn, sink: DbVitalsSink, clock: Clock, role: VitalsRole): AnyFn {
  return timed(query, clock, (args, ms) => sink.noteSql(role, sqlFamily(queryText(args[0])), ms));
}

/**
 * Notes on `sink` the gauges of `pool`, the wait of each `connect()` (also the one inside
 * `pool.query`) and the time of each statement on each client at its checkout, so a client that
 * the pool opened before the watch counts too.
 */
export function observePool(pool: pg.Pool, sink: DbVitalsSink, clock: Clock, role: VitalsRole = 'primary'): void {
  sink.registerPool(role, () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }));
  const connect = pool.connect.bind(pool) as AnyFn;
  pool.connect = timed(connect, clock, (_args, ms) => sink.noteCheckoutWait(role, ms)) as typeof pool.connect;
  const timedClients = new WeakSet<pg.PoolClient>();
  pool.on('acquire', (client) => {
    if (timedClients.has(client)) return;
    timedClients.add(client);
    client.query = timedQuery(client.query.bind(client) as AnyFn, sink, clock, role) as typeof client.query;
  });
}

/** Notes on `sink` the time of each statement of `client`, also inside a transaction. */
export function observePglite(client: PGlite, sink: DbVitalsSink, clock: Clock): void {
  const query = (target: PGlite | Transaction): void => {
    target.query = timedQuery(target.query.bind(target) as AnyFn, sink, clock, 'primary') as typeof target.query;
  };
  query(client);
  const transaction = client.transaction.bind(client);
  client.transaction = (<T,>(fn: (tx: Transaction) => Promise<T>): Promise<T> =>
    transaction((tx) => {
      query(tx);
      return fn(tx);
    })) as typeof client.transaction;
}

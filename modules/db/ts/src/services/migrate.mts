// The migration runner: one migration stream per project, applied under an advisory lock.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { type Clock, LaunchwrightError, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { AdoptConfig } from '../config.mts';
import { BASELINE_PREFIX, hasBaseline, KIT_TABLE, kitAdopt, type KitHistory, type KitMigration, kitState, readKitHistory } from './adopt.mts';
import type { Db } from './client.mts';
import { inTransaction, migrationFiles, splitStatements, withoutSchema } from './diff.mts';
import { lockClass } from './lock-classes.mts';
import { DEFAULT_SCHEMA, resolveTableName, type TableMap } from './names.mts';
import { pgError, rowsOf, SQLSTATE, tableExists } from './sql.mts';

/** The advisory lock key that `migrate()` holds for its run, and `resetSchema()` for its transaction. */
export const MIGRATION_LOCK = lockClass('db.migration');

/** The SQLSTATE codes of a lock wait that a migration gives up: `lock_not_available` and `deadlock_detected`. */
const LOCK_FAILURES: ReadonlySet<string> = new Set([SQLSTATE.lockNotAvailable, SQLSTATE.deadlockDetected]);

export interface MigrateOptions {
  /** The `lock_timeout` of each migration file. Default 5000 ms. */
  lockTimeoutMs?: number;
  /** The most attempts of one migration that gives up a lock wait. Default 20. */
  attempts?: number;
  /** The pause between two attempts. Default 15000 ms. */
  retryMs?: number;
  /** The clock of the pause and of the duration of each migration. Default `systemClock`. */
  clock?: Clock;
  /** Gets one `db.migration.lock_retry` line per retry. */
  log?: Logger;
  /**
   * Config `db.adopt`. A drizzle-kit history: its baseline row comes before the files. A baseline:
   * the run refuses to start it on a database that already has tables (`db.adopt.baseline`).
   */
  adopt?: AdoptConfig | undefined;
  /** Gets each migration file when it starts and when it is applied. */
  onMigration?: (event: MigrationEvent) => void;
}

/** A migration file of a `migrate()` run: before it runs, and after it ran, with its duration in ms. */
export type MigrationEvent = { name: string; state: 'applying' } | { name: string; state: 'applied'; ms: number };

/** The line that `lw db migrate` prints for a `MigrationEvent`: `applying <name>` or `applied <name> in <s>s`. */
export function migrationLine(event: MigrationEvent): string {
  return event.state === 'applying' ? `applying ${event.name}` : `applied ${event.name} in ${(event.ms / 1000).toFixed(1)}s`;
}

/** The line that `lw db migrate` and `lw dev` print for the `adopted` part of a `MigrateResult`. */
export function adoptedLine(adopted: NonNullable<MigrateResult['adopted']>): string {
  return `adopted the drizzle-kit history: baseline ${adopted.baseline}, ran ${adopted.ran.length} drizzle-kit migrations`;
}

/** The result of `migrate()`. `adopted` is set on the run that wrote the baseline of `adopt`. */
export interface MigrateResult {
  applied: string[];
  /** `ran`: the drizzle-kit migrations that ran, all of them on an empty database, none otherwise. */
  adopted?: { baseline: string; ran: string[] };
}

const MIGRATE_DEFAULTS = { lockTimeoutMs: 5_000, attempts: 20, retryMs: 15_000 };

/**
 * The table of applied migrations: table key `migrations` of module `db`, default name
 * `db_migrations`. Pass the map of the Db (`db.tables`); without it, the name is the default.
 */
export function migrationsTable(map: TableMap = {}): string {
  return resolveTableName('db', 'migrations', map);
}

/** A row of the migration table. */
export interface Applied {
  name: string;
  checksum: string;
}

/** A migration file: its name, the sha256 of its text, and its statements. */
export interface MigrationFile {
  name: string;
  checksum: string;
  statements: string[];
  /** False for a file that starts with `-- lw:no-transaction`: each statement then commits alone. */
  transaction: boolean;
}

/** The migration files of `dir` in name order. */
export async function readMigrations(dir: string): Promise<MigrationFile[]> {
  const out: MigrationFile[] = [];
  for (const name of await migrationFiles(dir)) {
    const text = await readFile(join(dir, name), 'utf8');
    out.push({ name, checksum: sha256(text), statements: splitStatements(text), transaction: inTransaction(text) });
  }
  return out;
}

/** The rows of migration table `table`, by name. None when the table is missing. */
export async function appliedMigrations(db: Db, table: string): Promise<Applied[]> {
  if (!(await tableExists(db, table))) return [];
  return rowsOf<Applied>(await db.execute(sql`select name, checksum from ${sql.identifier(table)} order by name`));
}

/** Creates the schema of `conn` when it is not `public`, and the migration table `table` in it. */
export async function ensureMigrationsTable(conn: Db, table: string): Promise<void> {
  if (conn.schema !== DEFAULT_SCHEMA) await conn.execute(sql`create schema if not exists ${sql.identifier(conn.schema)}`);
  await conn.execute(
    sql`create table if not exists ${sql.identifier(table)} (name text primary key, checksum text not null, applied_at timestamp with time zone not null default now())`,
  );
}

/**
 * With a baseline (`db.adopt.from` `baseline`), throws `db.adopt.baseline` when the database lacks
 * the first baseline file but holds a table other than the migration table: the baseline would run
 * on an existing schema. `lw db adopt --baseline` records the baseline on such a database.
 */
async function checkBaselineStart(conn: Db, table: string, files: MigrationFile[], done: Applied[], adopt: AdoptConfig | undefined): Promise<void> {
  if (adopt?.from !== 'baseline') return;
  const first = files[0];
  if (first === undefined || done.some((r) => r.name === first.name)) return;
  const others = rowsOf<{ n: number }>(
    await conn.execute(sql`select count(*)::int as n from pg_tables where schemaname = current_schema() and tablename <> ${table}`),
  );
  if ((others[0]?.n ?? 0) === 0) return;
  throw new LaunchwrightError(
    'db.adopt.baseline',
    `The database has tables but not the baseline migration ${first.name}. Run lw db adopt --baseline to record the baseline on this database.`,
    { context: { migration: first.name, through: adopt.through } },
  );
}

/** Throws `db.migration.changed` when the file of an applied migration changed after it ran. */
function checkUnchanged(files: MigrationFile[], done: Applied[]): void {
  const byName = new Map(files.map((f) => [f.name, f]));
  for (const row of done) {
    const file = byName.get(row.name);
    if (file && file.checksum !== row.checksum) {
      throw new LaunchwrightError(
        'db.migration.changed',
        `Migration ${row.name} changed after it was applied. Restore the file and put the change in a new migration.`,
        { context: { migration: row.name } },
      );
    }
  }
}

/**
 * Drops the schema of `db` with every table in it and creates it empty, under the migration lock.
 * `lw db reset` calls it only in a local or test environment.
 */
export async function resetSchema(db: Db, opts: { adopt?: AdoptConfig | undefined } = {}): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${MIGRATION_LOCK})`);
    await tx.execute(sql`drop schema if exists ${sql.identifier(db.schema)} cascade`);
    await tx.execute(sql`create schema ${sql.identifier(db.schema)}`);
    // Else the next migrate finds the whole history applied and runs none of it.
    if (kitAdopt(opts.adopt)) await tx.execute(sql.raw(`drop table if exists ${KIT_TABLE}`));
  });
}

/**
 * The migration files in `dir` that the database has not applied, in order. With `adopt`, the
 * baseline row (`drizzle-kit:<last tag>`) comes first while the database lacks it.
 */
export async function pendingMigrations(db: Db, dir: string, opts: { adopt?: AdoptConfig | undefined } = {}): Promise<string[]> {
  const files = await readMigrations(dir);
  const kit = kitAdopt(opts.adopt);
  const history = kit ? await readKitHistory(kit.folder) : undefined;
  const done = await appliedMigrations(db, migrationsTable(db.tables));
  checkUnchanged(files, done);
  const names = new Set(done.map((r) => r.name));
  const pending = files.filter((f) => !names.has(f.name)).map((f) => f.name);
  return history && !hasBaseline(done, history) ? [history.baseline.name, ...pending] : pending;
}

/**
 * The migrations that the database holds and `dir` has no file for, in name order: the database is
 * ahead of this checkout. With `adopt`, a drizzle-kit baseline row is not one.
 */
export async function unknownMigrations(db: Db, dir: string, opts: { adopt?: AdoptConfig | undefined } = {}): Promise<string[]> {
  const files = new Set((await readMigrations(dir)).map((f) => f.name));
  const kit = kitAdopt(opts.adopt);
  const done = await appliedMigrations(db, migrationsTable(db.tables));
  return done.map((r) => r.name).filter((name) => !files.has(name) && !(kit && name.startsWith(BASELINE_PREFIX)));
}

/** The run of each database object in this process, so two runs on one PGlite take turns. */
const runs = new WeakMap<object, Promise<unknown>>();

/** Runs `fn` after every earlier run on `key` in this process settles. */
function inTurn<T>(key: object, fn: () => Promise<T>): Promise<T> {
  const run = (runs.get(key) ?? Promise.resolve()).then(fn);
  runs.set(key, Promise.allSettled([run]));
  return run;
}

/** Runs `apply` again after `retryMs` while it fails on a lock wait, `attempts` times at most. */
async function retryOnLockFailure(apply: () => Promise<void>, migration: string, o: Required<Pick<MigrateOptions, 'attempts' | 'retryMs'>> & MigrateOptions): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await apply();
      return;
    } catch (err) {
      const code = pgError(err)?.code;
      if (code === undefined || !LOCK_FAILURES.has(code) || attempt >= o.attempts) throw err;
      o.log?.warn('db.migration.lock_retry', { migration, code, attempt, retryMs: o.retryMs });
      await (o.clock ?? systemClock).sleep(o.retryMs);
    }
  }
}

/** Runs `statements` in `tx`. A failed statement throws `code` and names `migration`. */
async function runStatements(tx: Db, statements: string[], code: string, migration: string): Promise<void> {
  for (const statement of statements) {
    try {
      await tx.execute(sql.raw(statement));
    } catch (cause) {
      throw new LaunchwrightError(code, `Migration ${migration} failed: ${messageOf(cause)}`, { cause, context: { migration } });
    }
  }
}

/** The index name of a `create index concurrently` statement: group 1 quoted, group 2 plain. */
const CONCURRENT_INDEX = /\bcreate\s+(?:unique\s+)?index\s+concurrently\s+(?:if\s+not\s+exists\s+)?(?:"((?:[^"]|"")+)"|(?!on\b)([a-z_][\w$]*))/gi;

/**
 * Throws `db.migration.index` when an index that `file` builds concurrently is invalid. Postgres
 * leaves such an index after a failed build, and `if not exists` then keeps it.
 */
async function checkIndexes(conn: Db, file: MigrationFile): Promise<void> {
  const built = file.statements.flatMap((s) => [...s.matchAll(CONCURRENT_INDEX)].map((m) => m[1]?.replaceAll('""', '"') ?? (m[2] as string).toLowerCase()));
  if (built.length === 0) return;
  const names = sql.join(
    built.map((name) => sql`${name}`),
    sql`, `,
  );
  const found = await conn.execute(
    sql`select c.relname as name from pg_index i join pg_class c on c.oid = i.indexrelid where not i.indisvalid and c.relnamespace = current_schema()::regnamespace and c.relname in (${names})`,
  );
  const invalid = rowsOf<{ name: string }>(found).map((r) => r.name);
  if (invalid.length === 0) return;
  throw new LaunchwrightError(
    'db.migration.index',
    `Migration ${file.name} left the invalid index ${invalid.join(', ')}. Put DROP INDEX CONCURRENTLY IF EXISTS before each CREATE INDEX CONCURRENTLY, and run the migration again.`,
    { context: { migration: file.name, indexes: invalid } },
  );
}

/**
 * Runs the statements of `file`: in one transaction, or one by one for a file without a transaction.
 * `before` and `after` run on the same connection, in the transaction when there is one. A failed
 * statement throws `code`.
 */
export async function runMigrationFile(conn: Db, file: MigrationFile, code: string, before: (tx: Db) => Promise<unknown>, after: (tx: Db) => Promise<unknown>): Promise<void> {
  const run = async (tx: Db): Promise<void> => {
    await before(tx);
    await runStatements(tx, file.statements, code, file.name);
    if (!file.transaction) await checkIndexes(tx, file);
    await after(tx);
  };
  await (file.transaction ? conn.transaction(run) : run(conn));
}

function insertRow(conn: Db, table: string, row: Applied): Promise<unknown> {
  return conn.execute(sql`insert into ${sql.identifier(table)} (name, checksum) values (${row.name}, ${row.checksum})`).then();
}

/**
 * Applies `file` and writes its row. Outside a transaction, a crash leaves the statements that ran
 * and no row, so the next run starts the file again from its first statement.
 */
async function applyFile(conn: Db, table: string, file: MigrationFile, lockTimeoutMs: number): Promise<void> {
  const timeout = Math.trunc(lockTimeoutMs);
  const record = (tx: Db): Promise<unknown> => insertRow(tx, table, file);
  if (file.transaction) return runMigrationFile(conn, file, 'db.migration.failed', async (tx) => tx.execute(sql.raw(`set local lock_timeout = ${timeout}`)), record);
  await runMigrationFile(conn, file, 'db.migration.failed', async (tx) => tx.execute(sql.raw(`set lock_timeout = ${timeout}`)), record);
}

/** Runs `fn` and then writes the row `name` in the migration table, in one transaction with `lock_timeout`. */
async function inMigration(conn: Db, table: string, row: Applied, lockTimeoutMs: number, fn: (tx: Db) => Promise<void>): Promise<void> {
  await conn.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local lock_timeout = ${Math.trunc(lockTimeoutMs)}`));
    await fn(tx);
    await insertRow(tx, table, row);
  });
}

/**
 * Writes the baseline of `history` when `done` lacks it. On an empty database the whole history
 * runs first, in the same transaction, as the drizzle-orm migrator runs it. A database that holds
 * the history runs none of it.
 */
async function adoptHistory(conn: Db, table: string, done: Applied[], history: KitHistory, o: typeof MIGRATE_DEFAULTS & MigrateOptions): Promise<MigrateResult['adopted']> {
  if (hasBaseline(done, history)) return undefined;
  const ran: KitMigration[] = (await kitState(conn, history)) === 'empty' ? history.migrations : [];
  const run = async (tx: Db): Promise<void> => {
    for (const m of ran) await runStatements(tx, splitStatements(m.text).map(withoutSchema), 'db.adopt.failed', m.tag);
  };
  await retryOnLockFailure(() => inMigration(conn, table, history.baseline, o.lockTimeoutMs, run), history.baseline.name, o);
  return { baseline: history.baseline.name, ran: ran.map((m) => m.tag) };
}

/**
 * Applies the pending migrations in `dir`, in name order. With `adopt`,
 * the baseline of the drizzle-kit history comes first, under the same lock. `onMigration` gets
 * each file before it runs and after it is applied.
 *
 * The run holds the session advisory lock `MIGRATION_LOCK` on one connection. That wait has no timeout, so a
 * second runner waits, then finds nothing to apply. Each file then runs in its own transaction with
 * `lock_timeout` (default 5 s) and no `statement_timeout`. A file that gives up a lock wait
 * (SQLSTATE 55P03) or loses a deadlock (40P01) rolls back alone and runs again after `retryMs`.
 * Any other failure throws `db.migration.failed`; the files before it stay applied. A file that
 * starts with the line `-- lw:no-transaction` runs statement by statement outside a transaction,
 * with the same `lock_timeout`. It starts again from its first statement after a lock failure or a
 * crash, so each of its statements must be safe to run twice. The run
 * creates the schema of `db` when it is not `public`; the migration table and every unqualified
 * name land in that schema.
 */
export async function migrate(db: Db, dir: string, opts: MigrateOptions = {}): Promise<MigrateResult> {
  const files = await readMigrations(dir);
  const kit = kitAdopt(opts.adopt);
  const history = kit ? await readKitHistory(kit.folder) : undefined;
  const table = migrationsTable(db.tables);
  const o = { ...MIGRATE_DEFAULTS, ...opts };
  const clock = o.clock ?? systemClock;
  return inTurn(db.orm, () =>
    db.connection(async (conn) => {
      // The session defaults of `db.session` must not end the wait for the run lock.
      await conn.execute(sql`set lock_timeout = 0`);
      await conn.execute(sql`set statement_timeout = 0`);
      await conn.execute(sql`select pg_advisory_lock(${MIGRATION_LOCK})`);
      try {
        await ensureMigrationsTable(conn, table);
        const done = await appliedMigrations(conn, table);
        checkUnchanged(files, done);
        await checkBaselineStart(conn, table, files, done, opts.adopt);
        const adopted = history ? await adoptHistory(conn, table, done, history, o) : undefined;
        const names = new Set(done.map((r) => r.name));
        const run: string[] = [];
        for (const file of files) {
          if (names.has(file.name)) continue;
          const started = clock.now();
          o.onMigration?.({ name: file.name, state: 'applying' });
          await retryOnLockFailure(() => applyFile(conn, table, file, o.lockTimeoutMs), file.name, o);
          o.onMigration?.({ name: file.name, state: 'applied', ms: clock.now() - started });
          run.push(file.name);
        }
        return adopted ? { applied: run, adopted } : { applied: run };
      } finally {
        await conn.execute(sql`select pg_advisory_unlock(${MIGRATION_LOCK})`);
        await conn.execute(sql`reset lock_timeout`);
        await conn.execute(sql`reset statement_timeout`);
      }
    }),
  );
}

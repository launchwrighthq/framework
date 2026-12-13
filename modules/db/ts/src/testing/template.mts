// Real Postgres for tests: one template database per Postgres user, checkout
// and schema, built once under an advisory lock, and one database per test worker cloned from it.
import * as fs from 'node:fs';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { threadId } from 'node:worker_threads';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { laneNumber, workerNumber } from '@launchwrighthq/kernel/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import type { AdoptConfig } from '../config.mts';
import { kitAdopt, readKitHistory } from '../services/adopt.mts';
import { createDb, type Db } from '../services/client.mts';
import { diffSnapshots, EMPTY_SNAPSHOT, migrationFiles } from '../services/diff.mts';
import { migrate } from '../services/migrate.mts';
import { checkTableMap, type RenameBy, type TableMap } from '../services/names.mts';
import { buildSnapshot } from '../services/snapshot.mts';
import type { AnyLwTable } from '../services/table.mts';

/**
 * The schema of a test database: a migration folder, or tables. Neither gives an empty schema.
 * `adopt` (config `db.adopt`) goes with `migrations`: `migrate()` adopts that history first.
 * `tableMap` and `renameBy` (config `db.tables` and `db.renameBy`) name the tables that the schema
 * makes and the tables of each query of the test Db.
 */
export interface SchemaSource {
  migrations?: string;
  tables?: AnyLwTable[];
  adopt?: AdoptConfig | undefined;
  tableMap?: TableMap | undefined;
  renameBy?: RenameBy | undefined;
}

/** Every test session gets these settings, so a leaked lock or transaction fails with a name. */
export const TEST_SESSION_OPTIONS = '-c lock_timeout=15s -c idle_in_transaction_session_timeout=60s';

/**
 * The `fs` write functions without the write guard of `@launchwrighthq/testing`. The caches of the
 * checkout lie outside the worker temp root, as golden files do. Outside a guarded worker it is plain `fs`.
 */
export interface RawFs {
  writeFileSync: typeof fs.writeFileSync;
  mkdirSync: typeof fs.mkdirSync;
  renameSync: typeof fs.renameSync;
  rmSync: typeof fs.rmSync;
}

export function rawFs(): RawFs {
  const kept = (globalThis as Record<symbol, unknown>)[Symbol.for('launchwright.testing.raw-fs')] as RawFs | undefined;
  return kept ?? fs;
}

function shortHash(text: string): string {
  return sha256(text).slice(0, 8);
}

/** The table map of `source`, checked: a bad name throws `db.table.name`. */
export function sourceMap(source: SchemaSource): TableMap {
  return checkTableMap(source.tableMap ?? {});
}

function checkSource(source: SchemaSource): void {
  if (source.migrations !== undefined && source.tables !== undefined) {
    throw new LaunchwrightError('db.testing.schema', 'Give a test database either migrations or tables, not both.');
  }
  if (source.adopt !== undefined && source.migrations === undefined) {
    throw new LaunchwrightError('db.testing.schema', 'Give a test database with adopt its migrations too: adopt only goes before a migration folder.');
  }
}

/**
 * 8 hex of the schema: the name and text of each migration file, or the snapshot of the tables.
 * With `adopt`, the tag and text of each drizzle-kit migration come first. Python has no `adopt`,
 * so the hash of an adopted history matches no Python template.
 */
export async function schemaHash(source: SchemaSource): Promise<string> {
  checkSource(source);
  if (source.tables !== undefined) return shortHash(JSON.stringify(buildSnapshot(source.tables, source.tableMap, source.renameBy)));
  let text = '';
  const kit = kitAdopt(source.adopt);
  if (kit !== undefined) {
    for (const m of (await readKitHistory(kit.folder)).migrations) text += `${kit.from}:${m.tag}\0${m.text}\0`;
  }
  if (source.migrations !== undefined) {
    for (const name of await migrationFiles(source.migrations)) text += `${name}\0${await readFile(join(source.migrations, name), 'utf8')}\0`;
  }
  return shortHash(text);
}

/** Creates the tables in `db`, under the table map of `db`, with the SQL that `lw db diff` would write for them. */
export async function createTables(db: Db, tables: AnyLwTable[]): Promise<void> {
  for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot(tables, db.tables, db.renameBy))) {
    await db.execute(sql.raw(statement));
  }
}

/** Creates the schema in `db`: `migrate()` over the migration folder (after `adopt`), or the SQL of the tables. */
export async function applySchema(db: Db, source: SchemaSource): Promise<void> {
  checkSource(source);
  if (source.migrations !== undefined) await migrate(db, source.migrations, { adopt: source.adopt });
  if (source.tables !== undefined) await createTables(db, source.tables);
}

/**
 * The checkout that runs the tests: `LW_TEST_CHECKOUT` (set by `lw test`), else the nearest folder
 * from the working folder that holds `.git`, else the working folder.
 */
export function checkoutRoot(env: Record<string, string | undefined> = process.env, cwd: string = process.cwd()): string {
  if (env.LW_TEST_CHECKOUT) return env.LW_TEST_CHECKOUT;
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return realpathSync(dir);
    if (dirname(dir) === dir) return resolve(cwd);
  }
}

/** The decoded Postgres user of the server URL `url`. A URL without a user gives the empty user. */
export function databaseUser(url: string): string {
  return decodeURIComponent(new URL(url).username);
}

/**
 * The names `lwt_<owner>_<schema>_tpl` and `lwt_<owner>_<schema>_w<N>`. `<owner>` is 8 hex of the
 * SHA-256 of the text `<user>@<checkout>`, so each Postgres role gets its own databases when two
 * workspaces of one host sync to one checkout path. A lane from 1 adds `#<lane>` to the text, so
 * two runs of one checkout at once get their own databases. Lane 0 keeps the names without a lane.
 */
export function databaseNames(checkout: string, schema: string, user: string, lane: number = laneNumber()): { template: string; worker: (n: number) => string } {
  const prefix = `lwt_${shortHash(`${user}@${checkout}${lane > 0 ? `#${lane}` : ''}`)}_${schema}`;
  return { template: `${prefix}_tpl`, worker: (n) => `${prefix}_w${n}` };
}

/** The tables schemas of the checkout, one file per test file: `.lw/cache/test-schemas/<8 hex of the file path>.json`. */
function tablesSchemaDir(checkout: string): string {
  return join(checkout, '.lw', 'cache', 'test-schemas');
}

/** One test file and the tables schemas that its last run used. */
interface TablesSchemaEntry {
  file: string;
  run: string;
  schemas: string[];
}

function readEntry(path: string): TablesSchemaEntry {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as TablesSchemaEntry;
  } catch (cause) {
    throw new LaunchwrightError('db.testing.schemas', `Cannot read ${path}. Delete the file: the next run of its test file writes it again.`, { cause, context: { path } });
  }
}

/**
 * Records that the test `file` uses the tables schema `schema` in run `run`. A new run of the file
 * replaces the schemas of its last run. `lw test gc` keeps the templates of the recorded schemas.
 */
export function recordTablesSchema(checkout: string, file: string, schema: string, run: string): void {
  const dir = tablesSchemaDir(checkout);
  const path = join(dir, `${shortHash(file)}.json`);
  const last = existsSync(path) ? readEntry(path) : null;
  const schemas = last !== null && last.run === run ? last.schemas : [];
  if (schemas.includes(schema)) return;
  const entry: TablesSchemaEntry = { file, run, schemas: [...schemas, schema] };
  const raw = rawFs();
  raw.mkdirSync(dir, { recursive: true });
  // A temp name of its own per process and thread, then a rename: a reader never sees half a file.
  const tmp = `${path}.${process.pid}.${threadId}.tmp`;
  raw.writeFileSync(tmp, JSON.stringify(entry));
  raw.renameSync(tmp, path);
}

/** The tables schemas that the test files of `checkout` used in their last run. The schemas of a removed test file are not current. */
export function recordedTablesSchemas(checkout: string, exists: (path: string) => boolean = existsSync): Set<string> {
  const dir = tablesSchemaDir(checkout);
  const out = new Set<string>();
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const entry = readEntry(join(dir, name));
    if (exists(entry.file)) for (const schema of entry.schemas) out.add(schema);
  }
  return out;
}

/** `LW_TEST_DATABASE_URL`, the maintenance database of the test Postgres. A missing value fails, never skips. */
export function serverUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.LW_TEST_DATABASE_URL;
  if (!url) {
    throw new LaunchwrightError(
      'testing.services',
      'LW_TEST_DATABASE_URL is not set. Run the tests with lw test: it starts the test Postgres that the installed modules need and sets the URL.',
    );
  }
  return url;
}

/** The URL of database `name` on the server of `url`, with the test session settings. */
export function databaseUrl(url: string, name: string): string {
  const out = new URL(url);
  out.pathname = `/${name}`;
  // %20, not the + of form encoding: libpq reads a + in a URL as a plus sign.
  out.search = `options=${encodeURIComponent(TEST_SESSION_OPTIONS)}`;
  return out.toString();
}

async function withClient<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
  } catch (cause) {
    throw new LaunchwrightError('testing.services', `Cannot connect to the test Postgres. Run lw test services up, then lw test services status.`, { cause });
  }
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function databaseState(client: pg.Client, name: string): Promise<'missing' | 'template' | 'plain'> {
  const rows = (await client.query<{ datistemplate: boolean }>('select datistemplate from pg_database where datname = $1', [name])).rows;
  if (rows.length === 0) return 'missing';
  return rows[0]!.datistemplate ? 'template' : 'plain';
}

/** Runs `fn` while `client` holds the advisory lock of `name`. Other checkouts and workers wait. */
async function locked<T>(client: pg.Client, name: string, fn: () => Promise<T>): Promise<T> {
  await client.query('select pg_advisory_lock(hashtext($1))', [`lwt:${name}`]);
  try {
    return await fn();
  } finally {
    await client.query('select pg_advisory_unlock(hashtext($1))', [`lwt:${name}`]);
  }
}

function ident(name: string): string {
  if (!/^[a-z0-9_]+$/.test(name)) throw new LaunchwrightError('db.testing.name', `"${name}" is not a test database name.`);
  return `"${name}"`;
}

async function comment(client: pg.Client, name: string, checkout: string, schema: string): Promise<void> {
  const text = JSON.stringify({ checkout, schema }).replaceAll("'", "''");
  await client.query(`comment on database ${ident(name)} is '${text}'`);
}

export interface TemplateOptions {
  /** The checkout path. Default: `checkoutRoot()`. */
  checkout?: string;
  /** Creates the schema in the new template database, given its URL. Default: nothing. */
  build?: (templateUrl: string) => Promise<void>;
}

/** The template that `templateDatabase` gave last in this process: the base of `workerDatabaseUrl()`. */
let current: { url: string; template: string } | null = null;

/**
 * Gives the template database of the user of `url`, this checkout and `schema` (8 hex), and builds
 * it when it does not exist. The build runs under a Postgres advisory lock, so two processes build
 * it once. The template is then marked `datistemplate`. A template left half built by a crash is
 * built again.
 * The comment of the database names the checkout and the schema, for `lw test gc`.
 */
export async function templateDatabase(url: string, schema: string, opts: TemplateOptions = {}): Promise<string> {
  const checkout = opts.checkout ?? checkoutRoot();
  const name = databaseNames(checkout, schema, databaseUser(url)).template;
  await withClient(url, (client) =>
    locked(client, name, async () => {
      const state = await databaseState(client, name);
      if (state === 'template') return;
      // No FORCE: the test role may not terminate an autovacuum worker, and a plain drop stops it.
      if (state === 'plain') await client.query(`drop database ${ident(name)}`);
      await client.query(`create database ${ident(name)}`);
      await opts.build?.(databaseUrl(url, name));
      await comment(client, name, checkout, schema);
      await client.query(`alter database ${ident(name)} is_template true`);
    }),
  );
  current = { url, template: name };
  return name;
}

/** The URL of the database of worker `n` (default: this worker), cloned from `template` when it does not exist. */
export async function workerDatabase(url: string, template: string, n: number = workerNumber()): Promise<string> {
  const name = template.replace(/_tpl$/, `_w${n}`);
  if (name === template) throw new LaunchwrightError('db.testing.name', `"${template}" is not a template database name.`);
  await withClient(url, (client) =>
    locked(client, template, async () => {
      if ((await databaseState(client, name)) !== 'missing') return;
      await client.query(`create database ${ident(name)} template ${ident(template)}`);
      const meta = (await client.query<{ text: string | null }>('select shobj_description(oid, $1) as text from pg_database where datname = $2', ['pg_database', template])).rows[0];
      if (meta?.text) await client.query(`comment on database ${ident(name)} is '${meta.text.replaceAll("'", "''")}'`);
    }),
  );
  return databaseUrl(url, name);
}

/** The URL of this worker's database for the template that `templateDatabase` gave last in this process. */
export function workerDatabaseUrl(): string {
  if (current === null) {
    throw new LaunchwrightError('db.testing.template', 'No template database yet. Call testDb({ driver: "pg" }), committedDb() or templateDatabase() first.');
  }
  return databaseUrl(current.url, current.template.replace(/_tpl$/, `_w${workerNumber()}`));
}

/**
 * The template database of `source` on the test Postgres, built from the schema when it does not
 * exist. A tables schema needs the test `file` that uses it: the schema is recorded before the
 * build, so `lw test gc` keeps the template between the build and the clone.
 */
export async function sourceTemplate(source: SchemaSource, file?: string): Promise<string> {
  const schema = await schemaHash(source);
  if (source.tables !== undefined) {
    if (file === undefined) throw new LaunchwrightError('db.testing.schema', 'Give the test file of a tables schema, so lw test gc keeps its template.');
    recordTablesSchema(checkoutRoot(), file, schema, process.env.LW_TEST_RUN_ID ?? `p${process.pid}`);
  }
  return templateDatabase(serverUrl(), schema, {
    build: async (templateUrl) => {
      const db = await createDb({ driver: 'pg', url: templateUrl, tables: source.tableMap, renameBy: source.renameBy });
      try {
        await applySchema(db, source);
      } finally {
        await db.close();
      }
    },
  });
}

/** The worker database of `source` (default: this worker): the template of the schema, then the worker clone. `file` as in `sourceTemplate`. */
export async function sourceDatabase(source: SchemaSource, n: number = workerNumber(), file?: string): Promise<string> {
  return workerDatabase(serverUrl(), await sourceTemplate(source, file), n);
}

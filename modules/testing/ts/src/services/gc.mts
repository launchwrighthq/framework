// `lw test gc`: drops the test databases of removed checkouts and the old
// schemas of the current checkout, deletes the RabbitMQ vhosts of ended runs, and removes the Redis
// of removed checkouts.
import { existsSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import pg from 'pg';
import { pidAlive } from './process.mts';
import { installedServices, type ServicesOptions, startServices, testServices } from './test-services.mts';

/**
 * A test database name (`databaseNames` of db/testing): the template `lwt_<owner>_<schema>_tpl`, a
 * worker clone `_w<N>`, or a fresh clone `_f<8 hex>` of one test (`fresh_database`).
 */
const DATABASE = /^lwt_[0-9a-f]{8}_[0-9a-f]{8}_(tpl|w\d+|f[0-9a-f]{8})$/;
/** The part of a clone name that its template name replaces with `_tpl`. */
const CLONE = /_(w\d+|f[0-9a-f]{8})$/;
/** A test vhost name: `lwt_p<pid>_w<N>`. */
const VHOST = /^lwt_p(\d+)_w\d+$/;
/** Postgres SQLSTATE `object_in_use`: a session still holds the database. */
const OBJECT_IN_USE = '55006';

export interface TestDatabaseRow {
  name: string;
  template: boolean;
  /** The database comment: `{"checkout": <path>, "schema": <8 hex>}`. */
  comment: string | null;
}

/** One database to drop, the template whose lock guards it, and why. */
export interface StaleDatabase {
  name: string;
  template: string;
  /** `removed`: the checkout folder is gone. `schema`: the current checkout no longer produces the schema. */
  reason: 'removed' | 'schema';
}

function owner(row: TestDatabaseRow): { checkout: string; schema: string } | null {
  if (row.comment === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.comment);
  } catch (cause) {
    throw new LaunchwrightError('testing.gc', `The comment of ${row.name} is not JSON. Drop the database by hand.`, { cause, context: { database: row.name } });
  }
  const p = parsed as { checkout?: unknown; schema?: unknown };
  return typeof p.checkout === 'string' && typeof p.schema === 'string' ? { checkout: p.checkout, schema: p.schema } : null;
}

export interface StaleOptions {
  /** True when the checkout folder exists. */
  exists: (path: string) => boolean;
  /** The checkout that runs gc. */
  checkout?: string;
  /** The schema hashes that the packages of `checkout` produce now. */
  current?: Set<string>;
}

/**
 * The test databases to drop, worker databases before their template: (a) every database of a
 * checkout that no longer exists; (b) every database of the current checkout whose schema is not in
 * `current`. A clone without a comment has the owner of its template in `rows`. A database with
 * no owner, and every database of another live checkout, stays.
 */
export function staleDatabases(rows: TestDatabaseRow[], opts: StaleOptions): StaleDatabase[] {
  const stale: Array<StaleDatabase & { isTemplate: boolean }> = [];
  const byName = new Map(rows.map((row) => [row.name, row]));
  for (const row of rows) {
    if (!DATABASE.test(row.name)) continue;
    const template = row.name.replace(CLONE, '_tpl');
    // A fresh clone carries no comment: it belongs to the owner of its template.
    const source = byName.get(template);
    const o = owner(row) ?? (source === undefined || source === row ? null : owner(source));
    if (o === null) continue;
    if (!opts.exists(o.checkout)) stale.push({ name: row.name, template, reason: 'removed', isTemplate: row.template });
    else if (o.checkout === opts.checkout && opts.current && !opts.current.has(o.schema)) stale.push({ name: row.name, template, reason: 'schema', isTemplate: row.template });
  }
  return [...stale.filter((s) => !s.isTemplate), ...stale.filter((s) => s.isTemplate)].map(({ isTemplate: _, ...s }) => s);
}

/** Folders that hold no migration of the checkout: dependencies, build output and other checkouts (`.claude/worktrees`). */
function skipped(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules' || name === 'dist' || name === '__pycache__';
}

function migrationFolders(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || skipped(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.name === 'migrations' && readdirSync(path).some((f) => f.endsWith('.sql'))) out.push(path);
    else out.push(...migrationFolders(path));
  }
  return out;
}

/** Config `db.adopt`, as the db module parses it. */
type Adopt = { from: string; folder?: string };

interface DbTesting {
  schemaHash(source: { migrations?: string; adopt?: Adopt }): Promise<string>;
  recordedTablesSchemas(checkout: string): Set<string>;
}

const dbTesting = async (): Promise<DbTesting> => (await import('@launchwrighthq/db/testing')) as DbTesting;

/** The schema hash of a migration folder, or of the empty schema for `undefined`. */
export type SchemaHasher = (migrations: string | undefined) => Promise<string>;

const dbHash: SchemaHasher = async (migrations) => (await dbTesting()).schemaHash(migrations === undefined ? {} : { migrations });

/** The tables schemas (`testDb({ tables })`) that the test files of a checkout used in their last run. */
export type TablesSchemas = (root: string) => Promise<Set<string>>;

const dbTables: TablesSchemas = async (root) => (await dbTesting()).recordedTablesSchemas(root);

/** The config section `db` as gc reads it. */
export interface DbSection {
  migrations?: string;
  adopt?: unknown;
}

export interface SchemasOptions {
  hash?: SchemaHasher;
  tables?: TablesSchemas;
  /** The config section `db` of the project. */
  db?: DbSection | undefined;
  /** The project folder that the paths of `db` start from. Default: the checkout. */
  project?: string | undefined;
}

/** The schema hash of `testDb({ migrations, adopt })` with the values of `db`, or null when `db.adopt` names no folder. */
async function adoptedHash(project: string, db: DbSection): Promise<string | null> {
  if (db.adopt === undefined) return null;
  const { adoptConfig } = await import('@launchwrighthq/db');
  const parsed = adoptConfig.safeParse(db.adopt);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => `db.adopt.${i.path.join('.')} ${i.message}`);
    throw new LaunchwrightError('testing.gc', `Config key db.adopt is invalid: ${keys.join('; ')}`, { context: { keys } });
  }
  if (parsed.data.from !== 'drizzle-kit') return null;
  const adopt = { ...parsed.data, folder: resolve(project, parsed.data.folder) };
  return (await dbTesting()).schemaHash({ migrations: resolve(project, db.migrations ?? 'packages/db/migrations'), adopt });
}

/**
 * The schema hashes that the packages of the checkout at `root` produce now: each `migrations` folder
 * with SQL files, the folder `db.migrations`, also after its adopted history, the empty schema, and the
 * tables schemas that the test files used in their last run.
 */
export async function checkoutSchemas(root: string, opts: SchemasOptions = {}): Promise<Set<string>> {
  const { hash = dbHash, tables = dbTables, db = {}, project = root } = opts;
  const hashes = new Set([await hash(undefined), ...(await tables(root))]);
  for (const folder of migrationFolders(root)) hashes.add(await hash(folder));
  if (db.migrations !== undefined && existsSync(resolve(project, db.migrations))) hashes.add(await hash(resolve(project, db.migrations)));
  const adopted = await adoptedHash(project, db);
  if (adopted !== null) hashes.add(adopted);
  return hashes;
}

export interface DropOptions {
  /** True when the checkout folder exists. Default: `existsSync`. */
  exists?: (path: string) => boolean;
  /** Only the databases of these checkouts. Default: every test database of the server. */
  checkouts?: string[];
  /** The checkout that runs gc, and the schema hashes its packages produce now (rule b). */
  checkout?: string;
  current?: Set<string>;
}

/**
 * Drops the stale test databases of the server of `url` and gives their names. Each drop holds the
 * advisory lock of its template, the lock that a template build and a worker clone take. Before the
 * drop of a database of a removed checkout, gc ends the sessions of its own role in it. The drop has
 * no `with (force)`: the role may not end an autovacuum worker, and a plain drop stops one. A
 * database that a session still uses after 5 s stays, and so does its template. Only the databases
 * that the role of `url` may drop count: on a devbox host, each workspace has its own role on one
 * shared server.
 */
export async function dropStaleDatabases(url: string, opts: DropOptions = {}): Promise<string[]> {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
  } catch (cause) {
    throw new LaunchwrightError('testing.services', 'Cannot connect to the test Postgres. Run lw test services up, then lw test services status.', { cause });
  }
  try {
    const rows = (
      await client.query<TestDatabaseRow>(
        "select datname as name, datistemplate as template, shobj_description(oid, 'pg_database') as comment from pg_database where datname like 'lwt\\_%' and pg_has_role(datdba, 'MEMBER')",
      )
    ).rows;
    const scoped = opts.checkouts ? rows.filter((r) => opts.checkouts!.includes(owner(r)?.checkout ?? '')) : rows;
    const stale = staleDatabases(scoped, {
      exists: opts.exists ?? existsSync,
      ...(opts.checkout !== undefined ? { checkout: opts.checkout } : {}),
      ...(opts.current ? { current: opts.current } : {}),
    });
    const busy = new Set<string>();
    const dropped: string[] = [];
    for (const s of stale) {
      const isTemplate = s.name === s.template;
      if (isTemplate && busy.has(s.template)) continue;
      await client.query('select pg_advisory_lock(hashtext($1))', [`lwt:${s.template}`]);
      try {
        if (isTemplate) await client.query(`alter database "${s.name}" is_template false`);
        if (s.reason === 'removed') {
          await client.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and usename = current_user and pid <> pg_backend_pid()', [s.name]);
        }
        await client.query(`drop database "${s.name}"`);
        dropped.push(s.name);
      } catch (cause) {
        if ((cause as { code?: string }).code !== OBJECT_IN_USE) throw new LaunchwrightError('testing.gc', `Cannot drop ${s.name}.`, { cause, context: { database: s.name } });
        if (isTemplate) await client.query(`alter database "${s.name}" is_template true`);
        busy.add(s.template);
      } finally {
        await client.query('select pg_advisory_unlock(hashtext($1))', [`lwt:${s.template}`]);
      }
    }
    return dropped;
  } finally {
    await client.end();
  }
}

/** The test vhosts of runs whose `lw test` process ended. */
export function staleVhosts(names: string[], alive: (pid: number) => boolean): string[] {
  return names.filter((name) => {
    const match = VHOST.exec(name);
    return match !== null && !alive(Number(match[1]));
  });
}

/** One call to the RabbitMQ management API of `api` (`http://user:pass@host:port`). */
function management(api: URL, method: string, path: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: api.hostname, port: api.port, path: `/api/${path}`, method, auth: `${decodeURIComponent(api.username)}:${decodeURIComponent(api.password)}`, agent: false },
      (res) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
        res.on('error', reject);
      },
    );
    req.on('error', (cause) => reject(new LaunchwrightError('testing.services', 'Cannot reach the RabbitMQ management API. Run lw test services up rabbitmq.', { cause })));
    req.end();
  });
}

/** Deletes the vhosts of ended runs on the RabbitMQ of `apiUrl` and gives their names. */
export async function deleteStaleVhosts(apiUrl: string, alive: (pid: number) => boolean = pidAlive): Promise<string[]> {
  const api = new URL(apiUrl);
  const list = await management(api, 'GET', 'vhosts');
  if (list.status !== 200) throw new LaunchwrightError('testing.gc', `RabbitMQ GET /api/vhosts answered ${list.status}: ${list.text}`);
  const stale = staleVhosts(
    (JSON.parse(list.text) as Array<{ name: string }>).map((v) => v.name),
    alive,
  );
  for (const name of stale) {
    const res = await management(api, 'DELETE', `vhosts/${encodeURIComponent(name)}`);
    if (res.status >= 300 && res.status !== 404) throw new LaunchwrightError('testing.gc', `RabbitMQ DELETE /api/vhosts/${name} answered ${res.status}: ${res.text}`);
  }
  return stale;
}

export interface GcResult {
  databases: string[];
  vhosts: string[];
  /** The checkouts whose Redis container and port went away. */
  redis: string[];
}

/**
 * `lw test gc`: starts the test Postgres (and RabbitMQ when an installed module lists it), drops
 * the stale test databases, deletes the vhosts of ended runs, and removes the Redis of each removed
 * checkout.
 */
export async function gcTestServices(root: string, opts: ServicesOptions & Pick<SchemasOptions, 'db' | 'project'> = {}): Promise<GcResult> {
  const services = await testServices(root, opts);
  const rabbit = installedServices(root).includes('rabbitmq');
  const env = await startServices(services, rabbit ? ['postgres', 'rabbitmq'] : ['postgres']);
  const databases = await dropStaleDatabases(env.LW_TEST_DATABASE_URL!, { checkout: services.root, current: await checkoutSchemas(services.root, { db: opts.db, project: opts.project }) });
  const vhosts = rabbit ? await deleteStaleVhosts(env.LW_TEST_RABBITMQ_API_URL!) : [];
  const redis: string[] = [];
  for (const checkout of await services.checkouts()) {
    if (existsSync(checkout.root)) continue;
    await services.removeCheckout(checkout.root);
    redis.push(checkout.root);
  }
  return { databases, vhosts, redis };
}

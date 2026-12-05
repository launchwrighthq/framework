// The database of a run: the refusal of a shared database, and the creation of the named local one.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { isLoopback } from './compose.mts';
import { type LoadDb, loadDb } from './migrations.mts';

/** An env file value that turns a flag on. */
const TRUE = new Set(['1', 'true', 'yes', 'on']);

/** A database name that `lw dev` creates: letters, digits, `_`, `-` and `$`, at most 63 bytes. */
const DB_NAME = /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/;

function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The Postgres URL of a run: `db.url` of a `pg` section, else `DATABASE_URL` of the env file.
 * Undefined without a `pg` section.
 */
export function runDatabaseUrl(config: Record<string, unknown>, values: Record<string, string>): string | undefined {
  const db = config.db;
  if (!isTable(db) || (db.driver ?? 'pg') !== 'pg') return undefined;
  const url = typeof db.url === 'string' ? db.url : values.DATABASE_URL;
  return url === undefined || url.trim() === '' ? undefined : url;
}

/** The host of a Postgres URL, for a message. It never gives the user or the password. */
function hostOf(url: string): string {
  try {
    return new URL(url).host || 'an unknown host';
  } catch (cause) {
    throw new LaunchwrightError('dev.db.url', 'The database URL of the run does not parse.', { cause });
  }
}

/**
 * Refuses a run on a database that is not on this machine, unless the env file says so with
 * `<key>=true`. A local run on a shared database would apply migrations and run the scheduled jobs
 * of every developer there. Gives `remote: true` for an accepted shared database.
 * Throws `dev.db.shared` that names the env file, the host and the key, never a value.
 */
export function checkSharedDb(config: Record<string, unknown>, values: Record<string, string>, envFile: string, key: string): { remote: boolean } {
  const url = runDatabaseUrl(config, values);
  if (url === undefined || isLoopback(url)) return { remote: false };
  if (TRUE.has((values[key] ?? '').trim().toLowerCase())) return { remote: true };
  const host = hostOf(url);
  throw new LaunchwrightError(
    'dev.db.shared',
    `The database of this run is on ${host}, a database this checkout does not own. Set ${key}=true in ${envFile} to run on it: lw dev then applies no migration and creates no database. Or use a local database.`,
    { context: { envFile, host, key } },
  );
}

/** A SQL string literal. */
const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`;

/**
 * Creates the database that a loopback Postgres URL names when the server lacks it. It connects to
 * the `postgres` maintenance database of the same server. Gives `created`, `present`, or `skipped`
 * for a URL without a database name. Throws `dev.db.name` for a name it does not create.
 */
export async function ensureDatabase(url: string, opts: { load?: LoadDb; log?: (line: string) => void } = {}): Promise<'created' | 'present' | 'skipped'> {
  let target: URL;
  try {
    target = new URL(url);
  } catch (cause) {
    throw new LaunchwrightError('dev.db.url', 'The database URL of the run does not parse.', { cause });
  }
  const name = decodeURIComponent(target.pathname.replace(/^\//, ''));
  if (name === '' || name === 'postgres') return 'skipped';
  if (!DB_NAME.test(name)) {
    throw new LaunchwrightError('dev.db.name', `lw dev does not create database "${name}". Use letters, digits, "_", "-" and "$", or create it by hand.`, { context: { name } });
  }
  const maintenance = new URL(target.toString());
  maintenance.pathname = '/postgres';
  const db = await (opts.load ?? loadDb)();
  const conn = await db.createDb({ driver: 'pg', url: maintenance.toString() });
  try {
    const found = await conn.execute(`SELECT 1 FROM pg_database WHERE datname = ${literal(name)}`);
    if (found.rows.length > 0) return 'present';
    await conn.execute(`CREATE DATABASE "${name}"`);
    opts.log?.(`created database ${name}`);
    return 'created';
  } catch (cause) {
    throw new LaunchwrightError('dev.db.create', `Cannot create database ${name} on ${target.host}.`, { cause, context: { name, host: target.host } });
  } finally {
    await conn.close();
  }
}

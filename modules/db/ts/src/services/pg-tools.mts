// pg_dump and the scratch database of `lw db adopt --baseline`. Both need a Postgres server (`pg`).
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { CHILD_TIMEOUT_MS, type DbConfig } from '../config.mts';
import type { ScratchDb } from './baseline.mts';
import { createDb, type Db } from './client.mts';
import { runChild } from './child.mts';

/** A SQLAlchemy scheme such as `postgresql+psycopg:` becomes `postgresql:`, which libpq reads. */
function toLibpq(parsed: URL): URL {
  if (/^postgres(ql)?\+/.test(parsed.protocol)) parsed.protocol = 'postgresql:';
  return parsed;
}

/** The `pg_dump` arguments and the added environment for a schema-only dump. The password goes in `PGPASSWORD`, never in argv. */
export function pgDumpCommand(url: string, schema: string, exclude: string[]): { args: string[]; env: Record<string, string> } {
  let parsed: URL;
  try {
    parsed = toLibpq(new URL(url));
  } catch (cause) {
    throw new LaunchwrightError('db.adopt.url', 'Config key db.url is not a postgres:// URL, which pg_dump needs.', { cause });
  }
  const env: Record<string, string> = parsed.password ? { PGPASSWORD: decodeURIComponent(parsed.password) } : {};
  parsed.password = '';
  const args = ['--schema-only', '--no-owner', '--no-privileges', '--no-comments', '--no-tablespaces', `--schema=${schema}`];
  for (const t of exclude) args.push(`--exclude-table=${t.includes('.') ? t : `${schema}.${t}`}`);
  args.push(`--dbname=${parsed.href}`);
  return { args, env };
}

/**
 * `pg_dump --schema-only` of one schema. `program` is the pg_dump to run, a path or a command
 * line split on spaces, such as `docker run --rm --network host -e PGPASSWORD postgres:17 pg_dump`.
 * Its major version must be at least the server's. A failed run throws `db.adopt.dump`.
 */
export async function pgDump(url: string, schema: string, exclude: string[], program = 'pg_dump', timeoutMs = CHILD_TIMEOUT_MS): Promise<string> {
  const { args, env } = pgDumpCommand(url, schema, exclude);
  const [command, ...prefix] = program.trim().split(/\s+/);
  if (!command) throw new LaunchwrightError('db.adopt.dump', 'The pg_dump program is empty. Give a path or a command line.');
  return runChild(command, [...prefix, ...args], { env, code: 'db.adopt.dump', timeoutMs });
}

/** The URL of database `name` on the server of `url`, with a scheme that libpq reads. */
export function databaseUrl(url: string, name: string): string {
  const parsed = toLibpq(new URL(url));
  parsed.pathname = `/${name}`;
  return parsed.href;
}

/** The fix of a scratch database failure on the server of `key`. */
function scratchFix(key: string): string {
  const rule = 'a pg_hba.conf rule that lets the role connect to the lw_adopt_* databases (database all, or /^lw_adopt_ on Postgres 16 and later)';
  const other = key === 'db.url' ? ', or pass --scratch-url <url> with the admin URL of another Postgres server' : '';
  return `The role of ${key} needs CREATEDB and ${rule}${other}.`;
}

/**
 * Creates an empty database `lw_adopt_<8 hex>` and checks that a connection to it opens. Without
 * `scratchUrl`, it goes on the server of `target`. With it, a connection to `scratchUrl` creates
 * it on that server, for a `db.url` role without CREATEDB. A failed create or connection throws
 * `db.adopt.scratch` with the fix, after it drops a created database. `drop` closes it, ends the other
 * sessions of the role in it, and drops it.
 */
export async function scratchDatabase(
  target: Db,
  cfg: DbConfig,
  open: (cfg: DbConfig) => Promise<Db> = createDb,
  program = 'pg_dump',
  scratchUrl?: string,
): Promise<ScratchDb> {
  const server = scratchUrl ?? cfg.url;
  if (!server) throw new LaunchwrightError('db.adopt.driver', 'lw db adopt --baseline needs driver pg with db.url.');
  const admin = scratchUrl === undefined ? target : await open({ ...cfg, url: scratchUrl });
  const name = `lw_adopt_${randomBytes(4).toString('hex')}`;
  const key = scratchUrl === undefined ? 'db.url' : '--scratch-url';
  const closeAdmin = async (): Promise<void> => {
    if (admin !== target) await admin.close();
  };
  // No FORCE: a role may not end an autovacuum worker, and a plain drop stops one. A pg_dump that
  // its time limit stopped can leave a session of the role, so the drop ends those sessions first.
  const dropScratch = async (): Promise<void> => {
    try {
      await admin.execute(
        sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name} and usename = current_user and pid <> pg_backend_pid()`,
      );
      await admin.execute(sql.raw(`drop database if exists "${name}"`));
    } finally {
      await closeAdmin();
    }
  };
  try {
    await admin.execute(sql.raw(`create database "${name}"`));
  } catch (cause) {
    await closeAdmin();
    throw new LaunchwrightError('db.adopt.scratch', `Cannot create the scratch database ${name} on the server of ${key}: ${messageOf(cause)}. ${scratchFix(key)}`, {
      cause,
      context: { name, key },
    });
  }
  const url = databaseUrl(server, name);
  const db = await open({ ...cfg, url });
  try {
    await db.execute(sql`select 1`);
  } catch (cause) {
    await db.close();
    await dropScratch();
    throw new LaunchwrightError(
      'db.adopt.scratch',
      `The server of ${key} created the scratch database ${name} but refused a connection to it: ${messageOf(cause)}. ${scratchFix(key)} The scratch database is dropped.`,
      { cause, context: { name, key } },
    );
  }
  return {
    db,
    dump: () => pgDump(url, cfg.schema, [], program),
    async drop() {
      await db.close();
      await dropScratch();
    },
  };
}

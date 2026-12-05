// `lw deploy backup restore`: decrypts a database copy of the backup unit and restores it with
// pg_restore. The passphrase goes to gpg on fd 3 and the database password goes in PGPASSWORD,
// so neither reaches argv or a log line.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { failureLine, type ProcessResult, type ProcessRunner, spawnProcess } from './process-runner.mts';

/** The name end of a database copy that `backup.sh` writes. */
export const DUMP_SUFFIX = '.dump.gpg';

const COUNT_TABLES = "select count(*) from pg_tables where schemaname not in ('pg_catalog', 'information_schema')";

/**
 * The bash body of the restore. `$1` is the copy and the rest is the pg_restore command. The key
 * arrives in `LW_RESTORE_KEY` and leaves the env before any program starts.
 */
const RESTORE_SCRIPT = [
  'set -euo pipefail',
  'key=$LW_RESTORE_KEY',
  'unset LW_RESTORE_KEY',
  'home=$(mktemp -d)',
  'trap \'gpgconf --homedir "$home" --kill all 2>/dev/null || true; rm -rf -- "$home"\' EXIT',
  'gpg --homedir "$home" --batch --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 --decrypt "$1" 3< <(printf \'%s\\n\' "$key") \\',
  '  | "${@:2}"',
].join('\n');

/** The libpq keys that a pg program in a container gets, by name only. */
const PG_KEYS = ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGSSLMODE'];

export interface RestoreInput {
  /** The path of a `<project>-db-<stamp>.dump.gpg` copy. */
  file: string;
  /** The database URL to restore into. */
  into: string;
  /** The passphrase of the copy: `BACKUP_ENCRYPTION_KEY` of the release env. */
  passphrase: string;
  /** True: restore into a database that holds tables, and drop each object of the copy first. */
  replace: boolean;
  cwd: string;
  /** The env of the child processes before the PG keys, such as `PATH`. */
  env: Readonly<Record<string, string>>;
  /**
   * An image whose `psql` and `pg_restore` run through Docker on the host network, such as
   * `postgres:17-alpine`. Absent: the programs of this host. Its major version must be at least
   * the version of the copy.
   */
  image?: string;
  run?: ProcessRunner;
}

export interface RestoreResult {
  /** The tables of the target before the restore. */
  tablesBefore: number;
  /** The tables of the target after the restore. */
  tablesAfter: number;
}

function restoreError(code: string, message: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError(`deploy.restore.${code}`, message, { context });
}

/** The libpq env of a Postgres URL. The password stays out of argv. */
export function pgEnv(url: string): Record<string, string> {
  let u: URL;
  try {
    u = new URL(url);
  } catch (cause) {
    throw new LaunchwrightError('deploy.restore.url', '--into must be a postgres:// URL', { cause });
  }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') throw restoreError('url', '--into must be a postgres:// URL', { protocol: u.protocol });
  const database = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (database === '' || u.hostname === '') throw restoreError('url', '--into must name a host and a database');
  const sslmode = u.searchParams.get('sslmode');
  return {
    PGHOST: decodeURIComponent(u.hostname),
    PGPORT: u.port || '5432',
    PGDATABASE: database,
    ...(u.username ? { PGUSER: decodeURIComponent(u.username) } : {}),
    ...(u.password ? { PGPASSWORD: decodeURIComponent(u.password) } : {}),
    ...(sslmode ? { PGSSLMODE: sslmode } : {}),
  };
}

/** A pg program of this host, or of `image` through Docker. The PG keys pass by name, never by value. */
function pgProgram(image: string | undefined, tool: string, args: string[]): string[] {
  if (image === undefined) return [tool, ...args];
  return ['docker', 'run', '--rm', '-i', '--network', 'host', ...PG_KEYS.flatMap((k) => ['-e', k]), image, tool, ...args];
}

async function countTables(input: RestoreInput, env: Record<string, string>): Promise<number> {
  const run = input.run ?? spawnProcess;
  const [command, ...args] = pgProgram(input.image, 'psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', COUNT_TABLES]) as [string, ...string[]];
  const r = await run({ command, args, cwd: input.cwd, env });
  const count = Number(r.stdout.trim());
  if (r.code !== 0 || !Number.isInteger(count)) throw restoreError('connect', `cannot read the tables of the target database: ${failureLine(r)}`, { host: env.PGHOST, database: env.PGDATABASE });
  return count;
}

/**
 * Decrypts `file` and restores it into the database of `into`. A database that holds tables
 * throws `deploy.restore.not-empty` unless `replace` is set. A failed decrypt or restore throws
 * `deploy.restore.failed`; pg_restore runs in one transaction, so the target keeps its state.
 */
export async function restoreBackup(input: RestoreInput): Promise<RestoreResult> {
  if (!input.file.endsWith(DUMP_SUFFIX)) throw restoreError('file', `${input.file} is not a database copy: the name must end in ${DUMP_SUFFIX}`, { file: input.file });
  if (input.passphrase.length < 32) throw restoreError('key', 'the backup passphrase must be 32 characters or more');
  const env = { ...input.env, ...pgEnv(input.into) };
  const tablesBefore = await countTables(input, env);
  if (tablesBefore > 0 && !input.replace) {
    throw restoreError('not-empty', `the target database holds ${tablesBefore} tables; restore into an empty database, or pass --replace`, { tables: tablesBefore });
  }
  const run = input.run ?? spawnProcess;
  const restore = pgProgram(input.image, 'pg_restore', [
    '--no-owner',
    '--no-privileges',
    '--exit-on-error',
    '--single-transaction',
    ...(input.replace ? ['--clean', '--if-exists'] : []),
    '--dbname',
    env.PGDATABASE as string,
  ]);
  const r: ProcessResult = await run({
    command: 'bash',
    args: ['-c', RESTORE_SCRIPT, 'lw-restore', input.file, ...restore],
    cwd: input.cwd,
    env: { ...env, LW_RESTORE_KEY: input.passphrase },
  });
  if (r.code !== 0) throw restoreError('failed', `the restore of ${input.file} failed: ${failureLine(r)}`, { file: input.file });
  return { tablesBefore, tablesAfter: await countTables(input, env) };
}

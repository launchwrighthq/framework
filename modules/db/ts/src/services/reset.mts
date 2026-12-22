// The facts and the typed confirmation of `lw db reset`.
import { createInterface } from 'node:readline';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import pg from 'pg';
import type { DbConfig } from '../config.mts';

/** The word that confirms a reset. */
export const RESET_WORD = 'DELETE';

/** The database that a reset drops. */
export interface ResetTarget {
  host: string;
  database: string;
  /** True when the database is on this machine: PGlite, a loopback address or a Unix socket. */
  local: boolean;
}

/** Shows `question` and gives the typed line. Undefined when the input ends without one. */
export type AskLine = (question: string) => Promise<string | undefined>;

function onThisMachine(host: string): boolean {
  return host.startsWith('/') || ['localhost', '::1', '0.0.0.0'].includes(host.toLowerCase()) || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * The database of `cfg`. For `pg`, the client itself resolves the host and the name, because a
 * `host` parameter of the URL and `PGHOST` can name another server than the URL shows. It opens no
 * connection. Throws `db.reset.url` for a URL that does not parse.
 */
export function resetTarget(cfg: DbConfig): ResetTarget {
  if (cfg.driver === 'pglite') return { host: 'this machine', database: cfg.dataDir === undefined ? 'PGlite in memory' : `PGlite in ${cfg.dataDir}`, local: true };
  let client: pg.Client;
  try {
    client = new pg.Client({ connectionString: cfg.url });
  } catch (cause) {
    throw new LaunchwrightError('db.reset.url', 'Config key db.url is not a postgres:// URL, so lw db reset cannot name the database.', { cause });
  }
  const host = client.host.replace(/^\[|\]$/g, '');
  return { host, database: client.database ?? '', local: onThisMachine(host) };
}

/** True when a reset of `target` in the environment `env` needs the typed word. A CI service has a host name, so `test` never asks. */
export function resetAsks(env: string, target: ResetTarget): boolean {
  if (env === 'test') return false;
  return env !== 'local' || !target.local;
}

/** `AskLine` on a terminal or a pipe. The question goes to `output`, so stdout holds the result only. */
export function askLine(question: string, input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stderr): Promise<string | undefined> {
  return new Promise((resolve) => {
    const terminal = (input as Partial<NodeJS.ReadStream>).isTTY === true;
    const lines = createInterface({ input, output, terminal });
    // The callback of `question` misses a last line with no newline. The `line` event gets it.
    lines.once('line', (line) => {
      resolve(line);
      lines.close();
    });
    lines.once('close', () => resolve(undefined));
    lines.setPrompt(question);
    lines.prompt();
  });
}

// The app servers of the e2e tier: one server per Playwright worker, on a port from
// the dev port registry, each with its own database cloned from the template.
import { type ChildProcess, spawn } from 'node:child_process';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { type Clock, LaunchwrightError, optionalPeer, systemClock } from '@launchwrighthq/kernel';
import { devApi } from '../../services/test-services.mts';

/** The app server that each e2e worker gets. */
export interface E2eServer {
  /** The shell command. `{port}` becomes the port; the env also holds `PORT` and `DATABASE_URL`. */
  command: string;
  /** The folder the command runs in. Default: the checkout root. */
  cwd?: string;
  /** The migration folder of the template database. Without it, the server gets no database. */
  migrations?: string;
  /** The path that answers below 500 when the server is ready. Default `/`. */
  readyPath?: string;
  /** The preferred port of worker 1; the registry gives the next free one. Default 4400. */
  port?: number;
}

export interface StartOptions {
  workers: number;
  /** The checkout root: the owner of the ports in the registry. */
  root: string;
  /** The machine-wide state folder of the port registry. Default: `LW_CONFIG_DIR`, else `~/.config/launchwright`. */
  configDir?: string;
  /** The env of the servers. Default: `process.env`. */
  env?: Record<string, string | undefined>;
  /** The time a server has to answer. Default 60 s. */
  readyMs?: number;
  clock?: Clock;
}

export interface RunningServers {
  /** The base URL of each worker, by parallel index. */
  urls: string[];
  /** Stops every server and frees its port. */
  stop(): Promise<void>;
}

/**
 * The e2e workers take the database numbers after the 16 runner workers, so an e2e
 * server never shares a database with a Vitest or pytest worker.
 */
const FIRST_DATABASE = 17;

/** The env key that carries the worker base URLs from globalSetup to the workers. */
export const BASE_URLS = 'LW_E2E_BASE_URLS';

/** The base URL of the worker with `index`: its started server, else the configured `baseURL`. */
export function baseUrlFor(index: number, env: Record<string, string | undefined>, configured: string | undefined): string | undefined {
  const list = env[BASE_URLS];
  if (!list) return configured;
  const url = list.split(',')[index];
  if (url === undefined) {
    throw new LaunchwrightError('testing.e2e', `Worker ${index} has no app server: globalSetup started ${list.split(',').length}.`, { context: { index } });
  }
  return url;
}

/** One HTTP status of `url`, or null when nothing listens yet. */
function status(url: string): Promise<number | null> {
  return new Promise((done) => {
    const req = request(url, { agent: false }, (res) => {
      res.resume();
      done(res.statusCode ?? null);
    });
    req.on('error', () => done(null));
    req.end();
  });
}

interface Started {
  child: ChildProcess;
  output: () => string;
  exit: Promise<number | null>;
}

function launch(command: string, cwd: string, env: Record<string, string | undefined>): Started {
  let text = '';
  // A process group of its own, so stop() reaches the shell and the server it starts. No timeout:
  // the app server runs for the whole e2e run; waitReady() limits the start and stop() ends it.
  const child = spawn(command, { shell: true, cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (d: Buffer) => (text = (text + d.toString()).slice(-4000)));
  child.stderr?.on('data', (d: Buffer) => (text = (text + d.toString()).slice(-4000)));
  const exit = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
  return { child, output: () => text, exit };
}

async function waitReady(url: string, started: Started, command: string, readyMs: number, clock: Clock): Promise<void> {
  const until = clock.now() + readyMs;
  let exited: number | null | undefined;
  void started.exit.then((code) => (exited = code));
  for (;;) {
    if (exited !== undefined) {
      throw new LaunchwrightError('testing.e2e', `The app server "${command}" exited with code ${exited} before it answered.\n${started.output()}`, { context: { command } });
    }
    const code = await status(url);
    if (code !== null && code < 500) return;
    if (clock.now() > until) {
      throw new LaunchwrightError('testing.e2e', `The app server "${command}" did not answer ${url} in ${readyMs / 1000} s.\n${started.output()}`, { context: { command, url } });
    }
    await clock.sleep(100);
  }
}

/**
 * Stops the process group of a server. The child is a shell, and the shell can exit before the
 * server that it started. So stop() waits until no process of the group is left: only then is
 * the port free. A group still alive after 10 s gets SIGKILL.
 */
async function stopOne(started: Started, clock: Clock): Promise<void> {
  const pid = started.child.pid;
  if (pid === undefined) return;
  /** Sends `signal` to the group. False when no process of the group is left. */
  const send = (signal: NodeJS.Signals | 0): boolean => {
    try {
      process.kill(-pid, signal);
      return true;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ESRCH') return false;
      throw new LaunchwrightError('testing.e2e', `Cannot stop the app server (pid ${pid}).`, { cause });
    }
  };
  const ended = async (ms: number): Promise<boolean> => {
    const until = clock.now() + ms;
    while (send(0)) {
      if (clock.now() > until) return false;
      await clock.sleep(25);
    }
    return true;
  };
  if (send('SIGTERM') && !(await ended(10_000))) {
    send('SIGKILL');
    if (!(await ended(10_000))) throw new LaunchwrightError('testing.e2e', `The app server (pid ${pid}) still runs 10 s after SIGKILL.`, { context: { pid } });
  }
  await started.exit;
}

/** The database URL of each e2e worker: the template of `migrations`, cloned and emptied per worker. */
async function workerDatabases(migrations: string, workers: number): Promise<string[]> {
  const db = await optionalPeer('@launchwrighthq/db/testing', () => import('@launchwrighthq/db/testing'));
  const client = await optionalPeer('@launchwrighthq/db', () => import('@launchwrighthq/db'));
  if (db === undefined || client === undefined) {
    throw new LaunchwrightError('testing.e2e', 'An e2e server with migrations needs the db module. Run lw add db.');
  }
  const urls: string[] = [];
  for (let i = 0; i < workers; i += 1) {
    const url = await db.sourceDatabase({ migrations }, FIRST_DATABASE + i);
    // The rows of the last e2e run stay in a clone; each run starts empty.
    const conn = await client.createDb({ driver: 'pg', url });
    try {
      await db.truncateFilled(conn);
    } finally {
      await conn.close();
    }
    urls.push(url);
  }
  return urls;
}

/** Starts one app server per worker and waits until each one answers. */
export async function startServers(server: E2eServer, opts: StartOptions): Promise<RunningServers> {
  const clock = opts.clock ?? systemClock;
  const env = opts.env ?? process.env;
  const dev = await devApi();
  const registry = new dev.PortRegistry(dev.portsFile(opts.configDir ?? dev.defaultConfigDir(env, homedir())));
  const requests = Array.from({ length: opts.workers }, (_, i) => ({ owner: `${resolve(opts.root)}#e2e#w${i + 1}`, port: (server.port ?? 4400) + i }));
  const given = await registry.claim(requests);
  const ports = requests.map((r) => given[r.owner]!);
  const databases = server.migrations ? await workerDatabases(resolve(opts.root, server.migrations), opts.workers) : [];
  const started: Started[] = [];
  const stop = async (): Promise<void> => {
    await Promise.all(started.map((s) => stopOne(s, clock)));
    await registry.release();
  };
  try {
    for (const [i, port] of ports.entries()) {
      const command = server.command.replaceAll('{port}', String(port));
      const one = launch(command, resolve(opts.root, server.cwd ?? '.'), { ...env, PORT: String(port), ...(databases[i] ? { DATABASE_URL: databases[i] } : {}) });
      started.push(one);
      await waitReady(`http://127.0.0.1:${port}${server.readyPath ?? '/'}`, one, command, opts.readyMs ?? 60_000, clock);
    }
  } catch (cause) {
    await stop();
    throw cause;
  }
  return { urls: ports.map((p) => `http://127.0.0.1:${p}`), stop };
}

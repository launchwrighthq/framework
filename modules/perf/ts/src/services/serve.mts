// `perf.serve`: starts the production server, waits until its `ready` address answers 200, and
// stops it at the end of the run.
import { spawn } from 'node:child_process';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import type { PerfServe } from '../config.mts';

/** A started server process. */
export interface ServedProcess {
  /** Resolves with the exit code when the process ends by itself or after `stop`. */
  exited: Promise<number | null>;
  /** The last lines of its output, for an error message. */
  tail(): string;
  stop(): Promise<void>;
}

export interface ServeDeps {
  start(command: string, cwd: string): ServedProcess;
  /** The HTTP status of a GET of `url`, or 0 when no server answers yet. */
  probe(url: string): Promise<number>;
  clock: Clock;
}

/** The pause between two probes of the `ready` address, in milliseconds. */
export const PROBE_INTERVAL_MS = 250;
/** How long `stop` waits after SIGTERM before SIGKILL, in milliseconds. */
const STOP_GRACE_MS = 5000;
const TAIL_CHARS = 2000;

export interface Served {
  /** The origin of the `ready` address. `lw perf run` measures the pages on it. */
  origin: string;
  stop(): Promise<void>;
}

function exitError(serve: PerfServe, code: number | null, proc: ServedProcess): LaunchwrightError {
  return new LaunchwrightError('perf.serve.exit', `perf.serve.exit: \`${serve.command}\` exited with code ${String(code)} before ${serve.ready} answered 200. Its output:\n${proc.tail()}`, {
    context: { command: serve.command, ready: serve.ready, code },
  });
}

/**
 * Starts `serve.command` and probes `serve.ready` until it answers 200. A `ready` address that
 * answers before the start throws `perf.serve.busy`, because another server holds the port. A
 * process that exits first throws `perf.serve.exit`. A server that is not ready within
 * `serve.timeoutMs` is stopped and throws `perf.serve.timeout`.
 */
export async function startServer(serve: PerfServe, cwd: string, deps: ServeDeps): Promise<Served> {
  const before = await deps.probe(serve.ready);
  if (before !== 0) {
    throw new LaunchwrightError('perf.serve.busy', `perf.serve.busy: ${serve.ready} answers ${before} before \`${serve.command}\` starts; stop the server that holds the port, or pass --url to measure it`, {
      context: { command: serve.command, ready: serve.ready, status: before },
    });
  }
  const proc = deps.start(serve.command, cwd);
  let exit: number | null | undefined;
  void proc.exited.then((code) => {
    exit = code;
  });
  const started = deps.clock.now();
  for (;;) {
    if (exit !== undefined) throw exitError(serve, exit, proc);
    if ((await deps.probe(serve.ready)) === 200) {
      // The answer counts only when the started process still runs.
      if (exit !== undefined) throw exitError(serve, exit, proc);
      return { origin: new URL(serve.ready).origin, stop: () => proc.stop() };
    }
    if (deps.clock.now() - started >= serve.timeoutMs) {
      await proc.stop();
      throw new LaunchwrightError('perf.serve.timeout', `perf.serve.timeout: ${serve.ready} did not answer 200 within ${serve.timeoutMs} ms after \`${serve.command}\` started. Raise perf.serve.timeoutMs or check the command.`, {
        context: { command: serve.command, ready: serve.ready, timeoutMs: serve.timeoutMs },
      });
    }
    await deps.clock.sleep(PROBE_INTERVAL_MS);
  }
}

/** The process functions that `stopOnSignals` needs. */
export interface SignalHost {
  once(signal: NodeJS.Signals, listener: () => void): unknown;
  off(signal: NodeJS.Signals, listener: () => void): unknown;
  listenerCount(signal: NodeJS.Signals): number;
  kill(pid: number, signal: NodeJS.Signals): unknown;
  pid: number;
}

const STOP_SIGNALS: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];

/**
 * Calls `stop` on SIGINT or SIGTERM until the returned function runs. After `stop`, the signal goes
 * to the process again when no other listener holds it, so the default exit still happens.
 */
export function stopOnSignals(stop: () => void, host: SignalHost = process): () => void {
  const listeners = new Map<NodeJS.Signals, () => void>();
  const release = (): void => {
    for (const [sig, listener] of listeners) host.off(sig, listener);
    listeners.clear();
  };
  for (const sig of STOP_SIGNALS) {
    const listener = (): void => {
      release();
      stop();
      if (host.listenerCount(sig) === 0) host.kill(host.pid, sig);
    };
    listeners.set(sig, listener);
    host.once(sig, listener);
  }
  return release;
}

/**
 * Runs `command` in a shell, in its own process group so that `stop` also ends its children. While
 * the process runs, a SIGINT or SIGTERM of this process sends SIGTERM to the group.
 */
export function startShell(command: string, cwd: string, clock: Clock): ServedProcess {
  const child = spawn(command, { cwd, shell: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const keep = (chunk: Buffer): void => {
    output = (output + chunk.toString('utf8')).slice(-TAIL_CHARS);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => resolve(code));
    child.once('error', (err) => {
      keep(Buffer.from(`${err.message}\n`));
      resolve(null);
    });
  });
  const signal = (sig: NodeJS.Signals): void => {
    if (child.pid === undefined || child.exitCode !== null) return;
    if (process.platform === 'win32') {
      child.kill(sig);
      return;
    }
    try {
      process.kill(-child.pid, sig);
    } catch (cause) {
      // ESRCH: the process group ended between the exit check and the signal.
      if ((cause as { code?: unknown }).code !== 'ESRCH') throw new LaunchwrightError('perf.serve.stop', `perf.serve.stop: cannot signal the server process ${child.pid}`, { cause });
    }
  };
  void exited.then(stopOnSignals(() => signal('SIGTERM')));
  return {
    exited,
    tail: () => output,
    async stop() {
      signal('SIGTERM');
      const done = await Promise.race([exited.then(() => true), clock.sleep(STOP_GRACE_MS).then(() => false)]);
      if (!done) signal('SIGKILL');
    },
  };
}

/** The status of a GET of `url`. A refused or reset connection means that no server answers yet: 0. */
export async function probeStatus(url: string): Promise<number> {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
    await res.body?.cancel();
    return res.status;
  } catch (cause) {
    if (cause instanceof TypeError || (cause instanceof DOMException && cause.name === 'TimeoutError')) return 0;
    throw new LaunchwrightError('perf.serve.probe', `perf.serve.probe: GET ${url} failed`, { cause, context: { url } });
  }
}

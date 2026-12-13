// Child processes of `lw test`: the runners and git. Output arrives as lines; the last 40 stay.
import { type ChildProcess, spawn } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * The `timeoutMs` of a child that runs as long as its work, such as a test runner that stops its own
 * hung tests. The call site says why it has no limit.
 */
export const NO_TIMEOUT = 'none';

export interface ChildOptions {
  cwd: string;
  env?: Record<string, string | undefined>;
  /** Each line of stdout and stderr, without the newline. */
  onLine?: (line: string) => void;
  /** Milliseconds before the child gets SIGKILL and the call rejects with `testing.process.timeout`, or `NO_TIMEOUT`. */
  timeoutMs: number | typeof NO_TIMEOUT;
  /** On abort the child gets SIGTERM, and SIGKILL when it still runs `stopGraceMs` later. The call resolves with its exit code. */
  signal?: AbortSignal;
  /** Default 5000. */
  stopGraceMs?: number;
}

/** The limit of `capture`: a git query, for example. */
const CAPTURE_TIMEOUT_MS = 60_000;

export interface ChildResult {
  /** The exit code. A signal gives 128 plus the signal number, as a shell reports it. */
  code: number;
  /** The last 40 lines of stdout and stderr. */
  tail: string[];
  /** Every stdout line. */
  stdout: string[];
}

const TAIL = 40;
/** The time a stopped child gets between SIGTERM and SIGKILL to end its work, such as a runner that closes its workers. */
const STOP_GRACE_MS = 5_000;
const SIGNALS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGABRT: 6, SIGKILL: 9, SIGSEGV: 11, SIGTERM: 15 };

function splitter(onLine: (line: string) => void): { push(chunk: Buffer): void; flush(): void } {
  let rest = '';
  return {
    push(chunk) {
      const parts = (rest + chunk.toString('utf8')).split('\n');
      rest = parts.pop() ?? '';
      for (const p of parts) onLine(p.replace(/\r$/, ''));
    },
    flush() {
      if (rest !== '') onLine(rest);
      rest = '';
    },
  };
}

/** Sends SIGTERM to `child` when `signal` aborts, then SIGKILL after `graceMs`. The returned function removes the listener. */
function stopOnAbort(child: ChildProcess, signal: AbortSignal | undefined, graceMs: number): () => void {
  if (signal === undefined) return () => undefined;
  let kill: NodeJS.Timeout | undefined;
  const stop = (): void => {
    child.kill('SIGTERM');
    kill = setTimeout(() => child.kill('SIGKILL'), graceMs);
    kill.unref();
  };
  if (signal.aborted) stop();
  else signal.addEventListener('abort', stop, { once: true });
  return () => {
    signal.removeEventListener('abort', stop);
    clearTimeout(kill);
  };
}

/**
 * Runs `cmd` with `args` (no shell). A command that cannot start rejects with `testing.process`. A
 * command that passes `timeoutMs` rejects with `testing.process.timeout` when it exits. A grandchild
 * that keeps the pipes open does not hold the call.
 */
export function runChild(cmd: string, args: string[], opts: ChildOptions): Promise<ChildResult> {
  const limit = opts.timeoutMs === NO_TIMEOUT ? undefined : opts.timeoutMs;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(limit === undefined ? {} : { timeout: limit, killSignal: 'SIGKILL' as const }),
    });
    child.on('exit', () => {
      if (limit === undefined || !child.killed) return;
      child.stdout.destroy();
      child.stderr.destroy();
      reject(new LaunchwrightError('testing.process.timeout', `${cmd} ran longer than ${limit} ms and was stopped`, { context: { cmd, timeoutMs: limit } }));
    });
    const tail: string[] = [];
    const stdout: string[] = [];
    const keep = (line: string): void => {
      tail.push(line);
      if (tail.length > TAIL) tail.shift();
      opts.onLine?.(line);
    };
    const out = splitter((line) => {
      stdout.push(line);
      keep(line);
    });
    const err = splitter(keep);
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => err.push(c));
    const unstop = stopOnAbort(child, opts.signal, opts.stopGraceMs ?? STOP_GRACE_MS);
    child.on('error', (cause) => reject(new LaunchwrightError('testing.process', `cannot start ${cmd}: ${cause.message}`, { cause, context: { cmd } })));
    child.on('close', (code, signal) => {
      unstop();
      out.flush();
      err.flush();
      resolve({ code: code ?? 128 + (signal ? (SIGNALS[signal] ?? 0) : 0), tail, stdout });
    });
  });
}

/** The stdout of a command that must exit 0. Any other exit throws `testing.process` with the last stderr lines. */
export async function capture(cmd: string, args: string[], cwd: string): Promise<string> {
  const r = await runChild(cmd, args, { cwd, timeoutMs: CAPTURE_TIMEOUT_MS });
  if (r.code !== 0) {
    throw new LaunchwrightError('testing.process', `${cmd} ${args.join(' ')} exited ${r.code}: ${r.tail.slice(-3).join(' ')}`, { context: { cmd, code: r.code } });
  }
  return r.stdout.join('\n');
}

/**
 * The env of a runner: this process's env without the variables of an outer Vitest and without
 * `LW_TEST_ARGS`, which belongs to this `lw test` only, plus `extra`.
 */
export function childEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !key.startsWith('VITEST') && key !== 'LW_TEST_ARGS') env[key] = value;
  return { ...env, ...extra };
}

/** True while a process with this pid exists. EPERM counts as alive: the process exists. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    throw new LaunchwrightError('testing.process', `Cannot check pid ${pid}.`, { cause });
  }
}

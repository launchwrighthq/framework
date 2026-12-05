// Runs one program and gives its stdout: pg_dump for `lw db adopt`, uv for `lw db import` and the
// Python `tables.py` renderer.
import { spawn } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The default time limit of a run. A pg_dump through `docker run` can pull its image first. */
export const CHILD_TIMEOUT_MS = 600_000;

export interface ChildOptions {
  cwd?: string;
  /** Variables added to the environment of the program. */
  env?: Record<string, string>;
  /** The error code of a failure. */
  code: string;
  /** Text written to stdin, which then closes. Default: an empty stdin. */
  input?: string;
  /** The run is killed and fails after this many milliseconds. Default `CHILD_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** The program name in the messages. Default `command`. */
  label?: string;
  /** Added to the message of a program that is not on PATH, such as how to install it. */
  install?: string;
}

/**
 * Runs `command args` and resolves with stdout. A missing program, a non-zero exit or a run longer
 * than `opts.timeoutMs` throws `opts.code`. The exit message has the last 3 stderr lines.
 */
export function runChild(command: string, args: string[], opts: ChildOptions): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? CHILD_TIMEOUT_MS;
  const label = opts.label ?? command;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      signal: AbortSignal.timeout(timeoutMs),
      killSignal: 'SIGKILL',
      ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}),
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    // A program that exits before it reads stdin breaks the pipe. The exit error carries that cause.
    let stdinError: Error | undefined;
    child.stdin.on('error', (cause) => (stdinError = cause));
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.stderr.on('data', (b: Buffer) => err.push(b));
    child.once('error', (cause) => reject(startError(cause, command, label, timeoutMs, opts)));
    child.once('close', (status) => {
      if (status === 0) return resolve(Buffer.concat(out).toString('utf8'));
      const tail = Buffer.concat(err).toString('utf8').trim().split('\n').slice(-3).join(' | ');
      reject(new LaunchwrightError(opts.code, `${label} exited with ${status}: ${tail}`, { ...(stdinError ? { cause: stdinError } : {}), context: { command, cwd: opts.cwd, status } }));
    });
    child.stdin.end(opts.input);
  });
}

/** The error of a run that did not start, or that the time limit killed. */
function startError(cause: Error, command: string, label: string, timeoutMs: number, opts: ChildOptions): LaunchwrightError {
  if (cause.name === 'AbortError') {
    return new LaunchwrightError(opts.code, `${label} did not finish within ${timeoutMs} ms and was stopped.`, { cause, context: { command, timeoutMs } });
  }
  if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
    return new LaunchwrightError(opts.code, `${command} is not on PATH${opts.install ? `; ${opts.install}` : ''}.`, { cause, context: { command } });
  }
  return new LaunchwrightError(opts.code, `Cannot run ${command}.`, { cause, context: { command } });
}

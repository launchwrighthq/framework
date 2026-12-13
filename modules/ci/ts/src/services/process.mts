// One child process with its output split into lines, a time budget, and a clean kill
// of the whole process group when the budget runs out.
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { PROCESS_LIMITS, type ProcessLimits } from '../config.mts';

export interface ProcessOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Each line of stdout and stderr, in arrival order, without the newline. */
  onLine?: (line: string) => void;
  /** Each line of stderr. When absent, stderr lines go to `onLine`. */
  onErrLine?: (line: string) => void;
  /**
   * Kills the process group after this many milliseconds. Each call names its budget. `null`: no
   * kill, for a child that an outer watchdog limits.
   */
  timeoutMs: number | null;
  /** Text written to stdin, then stdin closes. */
  input?: string;
  /** The time between SIGTERM and SIGKILL when the budget runs out. Default config `ci.killGraceMs`. */
  killGraceMs?: number;
}

export interface ProcessResult {
  /** The exit code. A signal gives 128 plus the signal number, as a shell reports it. */
  code: number;
  /** True when the time budget ran out and the process group was killed. */
  timedOut: boolean;
}

const SIGNALS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };

function lineSplitter(onLine: (line: string) => void): { push(chunk: Buffer): void; flush(): void } {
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

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (err) {
    // ESRCH: the group exited between the timer and the kill. Any other error is real.
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw new LaunchwrightError('ci.process.kill', `cannot kill process group ${pid}`, { cause: err });
  }
}

/**
 * After `ms`, calls `onExpire` and sends SIGTERM to the process group of `pid`, then SIGKILL
 * after `graceMs`. `cancel` stops both timers.
 */
function armBudget(pid: number | undefined, ms: number, graceMs: number, onExpire: () => void): { cancel(): void } {
  let hardKill: NodeJS.Timeout | undefined;
  const timer = setTimeout(() => {
    onExpire();
    if (pid === undefined) return;
    killGroup(pid, 'SIGTERM');
    hardKill = setTimeout(() => killGroup(pid, 'SIGKILL'), graceMs);
  }, ms);
  return {
    cancel() {
      clearTimeout(timer);
      if (hardKill) clearTimeout(hardKill);
    },
  };
}

/**
 * Runs `cmd` with `args` (no shell) in its own process group. Resolves with the exit code; a
 * command that cannot start rejects with LaunchwrightError `ci.process.spawn`.
 */
export function runProcess(cmd: string, args: string[], opts: ProcessOptions): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: [opts.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      detached: true,
    });
    const out = lineSplitter(opts.onLine ?? (() => undefined));
    const err = lineSplitter(opts.onErrLine ?? opts.onLine ?? (() => undefined));
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    if (opts.input !== undefined) child.stdin?.end(opts.input);
    let timedOut = false;
    const budget =
      opts.timeoutMs === null
        ? { cancel: () => undefined }
        : armBudget(child.pid, opts.timeoutMs, opts.killGraceMs ?? PROCESS_LIMITS.killGraceMs, () => {
            timedOut = true;
          });
    child.on('error', (e) => {
      budget.cancel();
      reject(new LaunchwrightError('ci.process.spawn', `cannot start ${cmd}: ${e.message}`, { cause: e, context: { cmd } }));
    });
    child.on('close', (code, signal) => {
      budget.cancel();
      out.flush();
      err.flush();
      resolve({ code: code ?? 128 + (signal ? (SIGNALS[signal] ?? 1) : 1), timedOut });
    });
  });
}

/**
 * The path of the first executable `name` in the PATH of `env`, or `name` itself when none is found
 * (the spawn then fails with `ci.process.spawn`). A tool of a step runs from the step's PATH.
 */
export function whichIn(name: string, env: NodeJS.ProcessEnv): string {
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (dir === '') continue;
    const path = join(dir, name);
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch (err) {
      // A folder of PATH without this tool: look in the next one.
      if (!['ENOENT', 'EACCES', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err;
    }
  }
  return name;
}

/**
 * Runs a short command and returns its stdout. A non-zero exit rejects with `ci.process.exit`. A
 * command that runs past `limits.captureTimeoutMs` is killed and rejects with `ci.process.timeout`.
 */
export async function capture(cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv, limits: ProcessLimits = PROCESS_LIMITS): Promise<string> {
  const lines: string[] = [];
  const errors: string[] = [];
  const timeoutMs = limits.captureTimeoutMs;
  const r = await runProcess(env ? whichIn(cmd, env) : cmd, args, { cwd, ...(env ? { env } : {}), onLine: (l) => lines.push(l), onErrLine: (l) => errors.push(l), timeoutMs, killGraceMs: limits.killGraceMs });
  if (r.timedOut) {
    throw new LaunchwrightError('ci.process.timeout', `${cmd} ${args.join(' ')} ran past its ${timeoutMs} ms budget and was killed`, {
      context: { cmd, timeoutMs },
    });
  }
  if (r.code !== 0) {
    throw new LaunchwrightError('ci.process.exit', `${cmd} ${args.join(' ')} exited ${r.code}: ${errors.slice(-3).join(' ')}`, {
      context: { cmd, code: r.code },
    });
  }
  return lines.join('\n');
}

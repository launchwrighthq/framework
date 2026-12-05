// `dev.before`: the project commands that run after the services and before the surfaces.
import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { BeforeConfig } from '../config.mts';

/** What one command of `dev.before` gets: its folder and its env. */
export interface BeforeStep {
  step: BeforeConfig;
  env: Record<string, string>;
}

export interface BeforeOptions {
  root: string;
  /** Output lines: stdout to `out`, stderr to `err`, each with the prefix `[before <name>]`. */
  out: (line: string) => void;
  err: (line: string) => void;
  /** Aborts the running command with SIGTERM to its process group. */
  signal: AbortSignal;
  shell?: string;
  /** The budget of each command. Past it, the command gets SIGTERM and the run fails with `dev.before.timeout`. Default: 30 minutes. */
  timeoutMs?: number;
}

/** The budget of one command of `dev.before`, such as a build or a code generator. */
export const BEFORE_TIMEOUT_MS = 1_800_000;

/** Runs one command with `/bin/sh -c` in its own process group. `stop` ends it. Gives its exit code and signal. */
function runStep(s: BeforeStep, opts: BeforeOptions, stop: AbortSignal): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  const cwd = isAbsolute(s.step.cwd) ? s.step.cwd : join(opts.root, s.step.cwd);
  return new Promise((resolve, reject) => {
    const child = spawn(opts.shell ?? '/bin/sh', ['-c', s.step.cmd], { cwd, env: s.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const prefix = `[before ${s.step.name}] `;
    if (child.stdout) createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (l) => opts.out(prefix + l));
    if (child.stderr) createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', (l) => opts.err(prefix + l));
    const abort = (): void => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'ESRCH') reject(new LaunchwrightError('dev.process.signal', `Cannot stop dev.before ${s.step.name}.`, { cause }));
      }
    };
    stop.addEventListener('abort', abort, { once: true });
    child.once('error', (cause) => {
      stop.removeEventListener('abort', abort);
      reject(new LaunchwrightError('dev.before.failed', `dev.before ${s.step.name} cannot start: ${cause.message}`, { cause, context: { name: s.step.name } }));
    });
    child.once('close', (code, signal) => {
      stop.removeEventListener('abort', abort);
      resolve({ code, signal });
    });
  });
}

/**
 * Runs each command in order. A command that exits with a code other than 0, or on a signal,
 * fails with `dev.before.failed` that names it, and the commands after it do not run. A command
 * that runs past its budget fails with `dev.before.timeout`.
 */
export async function runBefore(steps: BeforeStep[], opts: BeforeOptions): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? BEFORE_TIMEOUT_MS;
  for (const s of steps) {
    if (opts.signal.aborted) return;
    opts.err(`before ${s.step.name}: ${s.step.cmd}`);
    const budget = AbortSignal.timeout(timeoutMs);
    const { code, signal } = await runStep(s, opts, AbortSignal.any([opts.signal, budget]));
    if (code === 0) continue;
    if (opts.signal.aborted) return;
    if (budget.aborted) {
      throw new LaunchwrightError('dev.before.timeout', `dev.before ${s.step.name} ran past its ${timeoutMs} ms budget and was stopped. No surface started.`, { context: { name: s.step.name, timeoutMs } });
    }
    const how = signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`;
    throw new LaunchwrightError('dev.before.failed', `dev.before ${s.step.name} exited with ${how}. No surface started.`, { context: { name: s.step.name, code, signal } });
  }
}

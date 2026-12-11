// `dev.before`: the project commands that run after the services and before the surfaces.
import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { exitStopStep } from '@launchwrighthq/tunnel';
import { BEFORE_TIMEOUT_MS, type BeforeConfig } from '../config.mts';
import { childLines } from '@launchwrighthq/kernel/args';
import { hostPlatform } from './host.mts';
import { type SurfaceHost, surfaceHost } from './surface-host.mts';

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
  /** Aborts the running command with SIGTERM to its process group, or `taskkill /T /F` of its process tree on Windows. */
  signal: AbortSignal;
  shell?: string;
  /** The shell and the stop of a command. Default: `surfaceHost` of the platform of this machine. */
  host?: SurfaceHost;
  /** The budget of each command. Past it, the command gets SIGTERM and the run fails with `dev.before.timeout`. Default: `dev.limits.beforeTimeoutMs`, 30 minutes. */
  timeoutMs?: number;
}

/** Runs one command with the shell of the platform, in its own process group on Linux and macOS. `stop` ends it. Gives its exit code and signal. */
function runStep(s: BeforeStep, opts: BeforeOptions, host: SurfaceHost, stop: AbortSignal): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  const cwd = isAbsolute(s.step.cwd) ? s.step.cwd : join(opts.root, s.step.cwd);
  return new Promise((resolve, reject) => {
    const shell = host.shell(s.step.cmd);
    const child = spawn(opts.shell ?? shell.file, shell.args, { cwd, env: s.env, ...shell.options, stdio: ['ignore', 'pipe', 'pipe'] });
    const prefix = `[before ${s.step.name}] `;
    childLines(child, (line, stream) => (stream === 'stdout' ? opts.out(prefix + line) : opts.err(prefix + line)));
    const abort = (): void => {
      if (child.pid === undefined) return;
      try {
        // Nothing sends a second step, so Windows forces the stop: a console program can ignore the request.
        host.stop(exitStopStep(host.platform, child.pid));
      } catch (cause) {
        reject(new LaunchwrightError('dev.process.signal', `Cannot stop dev.before ${s.step.name}.`, { cause }));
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
  const host = opts.host ?? surfaceHost(hostPlatform(), { log: opts.err });
  for (const s of steps) {
    if (opts.signal.aborted) return;
    opts.err(`before ${s.step.name}: ${s.step.cmd}`);
    const budget = AbortSignal.timeout(timeoutMs);
    const { code, signal } = await runStep(s, opts, host, AbortSignal.any([opts.signal, budget]));
    if (code === 0) continue;
    if (opts.signal.aborted) return;
    if (budget.aborted) {
      throw new LaunchwrightError('dev.before.timeout', `dev.before ${s.step.name} ran past its ${timeoutMs} ms budget and was stopped. No surface started.`, { context: { name: s.step.name, timeoutMs } });
    }
    const how = signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`;
    throw new LaunchwrightError('dev.before.failed', `dev.before ${s.step.name} exited with ${how}. No surface started.`, { context: { name: s.step.name, code, signal } });
  }
}

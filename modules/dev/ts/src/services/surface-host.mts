// What the supervisor, `dev.before` and the tunnel commands do to a surface process on this
// machine: its shell, one stop step and the alive check. Tests give their own.
import { spawn } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Platform, StopStep } from '@launchwrighthq/tunnel';
import { PS_TIMEOUT_MS } from '../config.mts';
import { groupAlive, processAlive, type QueryRunner, runQuery } from './process.mts';
import { parseProcessRows, type ShellCommand, shellCommand, surfaceAlive, win32ProcessQuery } from './process-platform.mts';

export interface SurfaceHost {
  readonly platform: Platform;
  shell(cmd: string): ShellCommand;
  /** Runs one stop step and does not wait for it. A process that is gone is no error. */
  stop(step: StopStep): void;
  /**
   * True while the process group of `pid` has a process, or its process tree on Windows.
   * `goneAt` is the epoch millisecond at which the caller saw the root exit.
   */
  alive(pid: number, goneAt?: number): boolean;
}

export interface SurfaceHostOptions {
  /** The budget of the process list query and of one stop command. Default: `dev.limits.psTimeoutMs`. */
  psTimeoutMs?: number;
  /** One line when a stop command cannot start. Default: stderr. */
  log?: (line: string) => void;
  run?: QueryRunner;
}

/** Sends the signal of `step`, or starts its command. */
function runStop(step: StopStep, timeoutMs: number, log: (line: string) => void): void {
  if (step.kind === 'run') {
    const child = spawn(step.file, step.args, { stdio: 'ignore', windowsHide: true, timeout: timeoutMs });
    child.once('error', (cause) => log(`${step.file} ${step.args.join(' ')}: cannot start: ${cause.message}`));
    return;
  }
  try {
    process.kill(step.pid, step.signal);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ESRCH') return;
    throw new LaunchwrightError('dev.process.signal', `Cannot send ${step.signal} to process group ${-step.pid}.`, { cause });
  }
}

/** The surface behavior of `platform` on this machine. */
export function surfaceHost(platform: Platform, opts: SurfaceHostOptions = {}): SurfaceHost {
  const timeoutMs = opts.psTimeoutMs ?? PS_TIMEOUT_MS;
  const log = opts.log ?? ((line) => process.stderr.write(`lw dev: ${line}\n`));
  const run = opts.run ?? runQuery;
  const probe = {
    signal: (pid: number): boolean => (pid < 0 ? groupAlive(-pid) : processAlive(pid)),
    rows: () => parseProcessRows(run(win32ProcessQuery(), timeoutMs) ?? ''),
  };
  return {
    platform,
    shell: (cmd) => shellCommand(platform, cmd),
    stop: (step) => runStop(step, timeoutMs, log),
    alive: (pid, goneAt) => surfaceAlive(platform, pid, probe, goneAt),
  };
}

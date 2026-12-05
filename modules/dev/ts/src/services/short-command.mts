// One short command of a run (git, docker compose, a fleet hook) with a time budget.
import { spawn } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { RunnerResult } from './compose.mts';

export interface CommandOptions {
  cwd: string;
  /** With true, the output comes back. With false, it goes to the terminal. */
  capture: boolean;
  /**
   * Past this budget the command gets SIGTERM, and the call rejects with `dev.command.timeout`.
   * `'none'` is for a command that follows a stream until the user stops it.
   */
  timeoutMs: number | 'none';
  /** The error of a command that cannot start. */
  startError: (cause: NodeJS.ErrnoException) => LaunchwrightError;
}

/** Runs `cmd` with `args` (no shell). Gives the exit code and the captured output. */
export function runShortCommand(cmd: string, args: string[], opts: CommandOptions): Promise<RunnerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', timeout: opts.timeoutMs === 'none' ? undefined : opts.timeoutMs });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
    child.once('error', (cause) => reject(opts.startError(cause)));
    child.once('close', (code) => {
      // Only the `timeout` option of spawn kills the child, so a killed child ran past its budget.
      if (child.killed) {
        reject(new LaunchwrightError('dev.command.timeout', `${cmd} ${args.join(' ')} ran past its ${opts.timeoutMs} ms budget and was stopped.`, { context: { cmd, timeoutMs: opts.timeoutMs } }));
        return;
      }
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

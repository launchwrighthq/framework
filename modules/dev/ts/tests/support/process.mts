import { vi } from 'vitest';
import type { ProcessHost } from '../../src/services/process.mts';

/** The start time that `SELF_HOST` gives this test process, in epoch milliseconds. */
export const SELF_START = 1765360800123;

/**
 * A Windows process host that knows this test process only, at `SELF_START`. The locks and port
 * leases of a unit test read it, so no PowerShell, `ps` or `/proc` read runs on any host.
 */
export const SELF_HOST: ProcessHost = {
  platform: 'win32',
  hasProc: false,
  run: (command) =>
    command.args.at(-1)?.includes(`-Filter 'ProcessId=${process.pid}'`) ? JSON.stringify({ ProcessId: process.pid, ParentProcessId: 1, Start: SELF_START, CommandLine: 'node' }) : '',
};

/** True while a process with this pid exists. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw cause;
  }
}

/** A pid above the Linux limit (2^22): no process ever has it. */
export const DEAD_PID = 4_194_305;

/**
 * Waits for `fn` to give a value that is not undefined. A real child process sets the pace. The
 * 30 s deadline only ends a hang: a process start or a report on a loaded machine can take seconds.
 */
export async function until<T>(fn: () => Promise<T | undefined> | T | undefined, what = 'a condition', ms = 30_000): Promise<T> {
  return vi.waitFor(
    async () => {
      const value = await fn();
      if (value === undefined) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
      return value;
    },
    { timeout: ms, interval: 25 },
  );
}

/** The error that a promise rejects with. Fails when it resolves. */
export async function rejection(p: Promise<unknown>): Promise<Error & { code?: string; context?: Record<string, unknown> }> {
  return p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e as Error & { code?: string; context?: Record<string, unknown> },
  );
}

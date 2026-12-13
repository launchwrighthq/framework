// The pytest part of a run: the `launchwright` plugin through its entry point, with the plan files.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { childEnv, NO_TIMEOUT, runChild } from './process.mts';
import type { Runner, RunnerCall } from './run.mts';

/** The command: the project's `.venv` Python when it exists, else `uv run`. `call.args` come before the files. */
export function pytestCommand(python: string | null, call: Omit<RunnerCall, 'env' | 'out'>): string[] {
  const head = python === null ? ['uv', 'run', 'pytest'] : [python, '-m', 'pytest'];
  return [...head, '-p', 'launchwright', ...(call.coverage ? ['--cov'] : []), ...(call.args ?? []), ...(call.files ?? [])];
}

/**
 * Runs pytest in a child process from the project root. The env holds the `LW_TEST_*` variables, and
 * `LW_TEST_RUN=1` makes the plugin check the layout and refuse skips.
 */
export const pytestRunner: Runner = async (call) => {
  const venv = join(call.root, '.venv', 'bin', 'python');
  const [cmd, ...args] = pytestCommand(existsSync(venv) ? venv : null, call) as [string, ...string[]];
  // No limit: a run takes as long as its tests, and pytest stops a hung test after 300 s itself.
  const r = await runChild(cmd, args, { cwd: call.root, env: childEnv({ ...call.env, LW_TEST_RUN: '1' }), onLine: call.out, timeoutMs: NO_TIMEOUT, ...(call.signal ? { signal: call.signal } : {}) });
  return { code: r.code, tail: r.tail };
};

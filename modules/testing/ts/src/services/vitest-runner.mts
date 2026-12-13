// The Vitest part of a run: the workspace root config (`lwVitest()`) with the plan files.
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { childEnv, NO_TIMEOUT, runChild } from './process.mts';
import type { Runner, RunnerCall } from './run.mts';

/** The arguments after `node`: the Vitest entry, `run`, the root, coverage and the absolute file paths. */
export function vitestCommand(bin: string, call: Omit<RunnerCall, 'env' | 'out'>): string[] {
  const files = (call.files ?? []).map((f) => (isAbsolute(f) ? f : join(call.root, f)));
  return [bin, 'run', '--root', call.root, ...(call.coverage ? ['--coverage'] : []), ...files];
}

/** The `vitest.mjs` entry that the project at `root` resolves. */
export function vitestBin(root: string): string {
  try {
    return join(dirname(createRequire(join(root, 'package.json')).resolve('vitest/package.json')), 'vitest.mjs');
  } catch (cause) {
    throw new LaunchwrightError('testing.runner', `cannot resolve vitest from ${root}. Add vitest to the dev dependencies and run the package install.`, { cause });
  }
}

/** Runs Vitest in a child process. The env holds the `LW_TEST_*` variables of task 3. */
export const vitestRunner: Runner = async (call) => {
  // No limit: a run takes as long as its tests, and Vitest stops a hung test after 60 s itself.
  const r = await runChild(process.execPath, vitestCommand(vitestBin(call.root), call), { cwd: call.root, env: childEnv(call.env), onLine: call.out, timeoutMs: NO_TIMEOUT, ...(call.signal ? { signal: call.signal } : {}) });
  return { code: r.code, tail: r.tail };
};

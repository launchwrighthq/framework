import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe } from 'vitest';
import { currentTestFile } from './current-test.mts';

/** The git-ignored file that holds the provider keys of the live tests. */
export const LIVE_ENV_FILE = '.env.live';

/** The first `LIVE_ENV_FILE` in `from` or in a folder above it, or null. */
function findLiveEnv(from: string): string | null {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const file = join(dir, LIVE_ENV_FILE);
    if (existsSync(file)) return file;
    if (dirname(dir) === dir) return null;
  }
}

/** Where the live keys are: the path in `LW_TEST_LIVE_ENV`, else the first live env file in `from` or above it. */
export interface LiveEnvSource {
  from?: string | undefined;
  env?: Record<string, string | undefined>;
}

/**
 * The live env file and every key in it with a value. `liveEnv` and `liveRecorder` both read the
 * keys here, so the recorder redacts the values that the live test sends. `file` is null when no
 * file is found.
 */
export function liveEnvValues(opts: LiveEnvSource = {}): { file: string | null; values: Map<string, string> } {
  const named = (opts.env ?? process.env).LW_TEST_LIVE_ENV;
  const file = named !== undefined && named !== '' ? named : findLiveEnv(opts.from ?? process.cwd());
  const values = new Map<string, string>();
  if (file === null || !existsSync(file)) return { file: null, values };
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    const value = m?.[2]?.trim().replace(/^(['"])(.*)\1$/, '$2');
    if (m?.[1] !== undefined && value !== undefined && value !== '') values.set(m[1], value);
  }
  return { file, values };
}

/**
 * The provider keys of a live test. A worker env holds no provider key, so the test
 * reads them from a git-ignored file: the path in `LW_TEST_LIVE_ENV`, else the first `.env.live`
 * in `from` (default: the working folder) or a folder above it. A worktree under
 * `.claude/worktrees/` so finds the file of its main checkout. A missing file or key throws
 * `testing.live-env` with the key names, never a value.
 */
export function liveEnv<K extends string, O extends string = never>(
  required: readonly K[],
  optional: readonly O[] = [],
  opts: LiveEnvSource = {},
): Record<K, string> & Partial<Record<O, string>> {
  const { file, values } = liveEnvValues(opts);
  if (file === null) {
    throw new LaunchwrightError('testing.live-env', `A live test needs the git-ignored file ${LIVE_ENV_FILE} with ${required.join(', ')}. Set LW_TEST_LIVE_ENV to its path, or put it at the checkout root.`, {
      context: { file, keys: required },
    });
  }
  const missing = required.filter((k) => !values.has(k));
  if (missing.length > 0) {
    throw new LaunchwrightError('testing.live-env', `${file} has no value for ${missing.join(', ')}.`, { context: { file, keys: missing } });
  }
  const out: Record<string, string> = {};
  for (const key of [...required, ...optional]) {
    const value = values.get(key);
    if (value !== undefined) out[key] = value;
  }
  return out as Record<K, string> & Partial<Record<O, string>>;
}

/** The global key of the live providers per test file. The network guard reads it. */
export const LIVE_PROVIDERS = Symbol.for('launchwright.testing.live-providers');

/** The providers that `lw test --live <provider>` names, from `LW_TEST_LIVE`. */
export function liveProviders(env: Record<string, string | undefined> = process.env): string[] {
  return (env.LW_TEST_LIVE ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');
}

/** The live providers that the test file `file` named through `live()`. */
export function providersOf(file: string): string[] {
  const map = (globalThis as Record<symbol, Map<string, Set<string>> | undefined>)[LIVE_PROVIDERS];
  return [...(map?.get(file) ?? [])];
}

function record(provider: string): void {
  const file = currentTestFile();
  if (file === null) return;
  const g = globalThis as Record<symbol, Map<string, Set<string>> | undefined>;
  const map = (g[LIVE_PROVIDERS] ??= new Map());
  map.set(file, (map.get(file) ?? new Set()).add(provider));
}

function nothing(): typeof describe {
  const target = (() => undefined) as unknown as typeof describe;
  const proxy: typeof describe = new Proxy(target, {
    get: () => proxy,
    apply: () => proxy,
  });
  return proxy;
}

/**
 * `describe` for the tests of one real provider. Without `--live <provider>` it
 * registers nothing, so the tests never show as skips. With it, the network guard lets the
 * file reach the hosts of the provider only.
 */
export function live(provider: string): typeof describe {
  if (!liveProviders().includes(provider)) return nothing();
  record(provider);
  return describe;
}

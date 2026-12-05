import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/** The global key under which the guard setup keeps the `fs` write functions it wrapped. */
export const RAW_FS = Symbol.for('launchwright.testing.raw-fs');
/**
 * The global key of the cache folder of the checkout, `<checkout>/.lw/cache`, in a test worker.
 * `@launchwrighthq/db` keeps the fresh PGlite cluster there, so a new worker loads it instead of
 * running initdb.
 */
export const CACHE_DIR = Symbol.for('launchwright.testing.cache-dir');

export interface RawFs {
  writeFileSync: typeof writeFileSync;
  mkdirSync: typeof mkdirSync;
  renameSync: typeof renameSync;
  rmSync: typeof rmSync;
  readFileSync: typeof readFileSync;
}

/**
 * The unwrapped `fs` functions. The framework writes golden files and the PGlite snapshot cache
 * with them, because these files lie outside the worker temp root that the write guard allows. The
 * capability probe of `needs(...)` reads `/proc/self/cgroup` with `readFileSync`.
 */
export function rawFs(): RawFs {
  const kept = (globalThis as Record<symbol, unknown>)[RAW_FS] as RawFs | undefined;
  return kept ?? { writeFileSync, mkdirSync, renameSync, rmSync, readFileSync };
}

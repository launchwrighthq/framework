import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { moduleRootOf } from './tiers.mts';

/** The absolute path of the test file that runs now, or null outside a Vitest worker. */
export function currentTestFile(): string | null {
  const path = expect.getState().testPath;
  return typeof path === 'string' && path !== '' ? path : null;
}

/**
 * Resolves a fixture path. A URL or an absolute path stays as it is. A relative path is read from
 * the module root of the running test file (`fixtures/` sits at the module root).
 */
export function fixturePath(file: string | URL): string {
  if (file instanceof URL) return fileURLToPath(file);
  if (isAbsolute(file)) return file;
  const test = currentTestFile();
  return resolve(test === null ? process.cwd() : moduleRootOf(test), file);
}

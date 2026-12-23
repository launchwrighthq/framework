import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';

/**
 * Makes an empty folder under the worker temp root. Inside a test, the folder goes away when
 * the test finishes. A folder from a `beforeAll` hook goes away with the worker temp root.
 */
export async function tmpDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-'));
  try {
    onTestFinished(() => rm(dir, { recursive: true, force: true }));
  } catch (error) {
    // Only the refusal tells a hook from a test: `expect` keeps the name of the last test in a hook.
    if (!(error instanceof Error && error.message.includes('can only be called inside a test'))) throw error;
  }
  return dir;
}

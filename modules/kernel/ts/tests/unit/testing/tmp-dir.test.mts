import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import { tmpDir } from '../../../src/testing/tmp-dir.mts';

describe('tmpDir', () => {
  const made: string[] = [];

  afterAll(() => {
    if (made.length !== 1) throw new Error(`expected one tmpDir folder, got ${made.length}`);
    for (const dir of made) if (existsSync(dir)) throw new Error(`tmpDir left ${dir} behind`);
  });

  it('makes an empty folder under the worker temp root', async () => {
    const dir = await tmpDir();
    expect(dir.startsWith(tmpdir())).toBe(true);
    expect(existsSync(dir)).toBe(true);
    made.push(dir);
  });
});

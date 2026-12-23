import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

describe('tmpDir in a beforeAll hook', { shuffle: false }, () => {
  it('leaves its test name behind for the next hook', () => {
    expect(expect.getState().currentTestName).toContain('leaves its test name behind');
  });

  describe('after another test of the file', () => {
    let dir: string;
    beforeAll(async () => {
      dir = await tmpDir();
    });

    it('keeps the folder for the first test', () => {
      expect(existsSync(dir)).toBe(true);
    });

    it('keeps the folder for the second test', () => {
      expect(existsSync(dir)).toBe(true);
    });
  });
});

import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { ORIGINAL_CHECKER as ORIGINAL } from '../../support/paths.mts';
import { runTs, writeCases } from '../../support/layout-cases.mts';

describe('checkDir: the port of check_env_layout.py', () => {
  const directories = writeCases();

  it('gives the same output as the original Python script on every case', async () => {
    let python = '';
    try {
      python = execFileSync('python3', ['-I', ORIGINAL, ...directories], { encoding: 'utf8' });
    } catch (error) {
      const failed = error as { status?: number; stdout?: string };
      if (failed.status !== 1 || failed.stdout === undefined) throw new Error('the original checker failed to run', { cause: error });
      python = failed.stdout;
    }
    const ts = await runTs(directories);
    expect(ts.out).toEqual(python.split('\n').filter((line) => line !== ''));
    expect(ts.code).toBe(1);
  });
});

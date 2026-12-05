import { describe, expect, it } from 'vitest';
import { runChild } from '../../../src/services/process.mts';

const STUCK = ['-e', 'setInterval(() => undefined, 1000)'];

describe('runChild', () => {
  it('stops a stuck command when its timeout passes', async () => {
    await expect(runChild(process.execPath, STUCK, { cwd: import.meta.dirname, timeoutMs: 300 })).rejects.toMatchObject({
      code: 'testing.process.timeout',
      context: { timeoutMs: 300 },
    });
  });

  it('gives the exit code of a command that ends before its timeout', async () => {
    const r = await runChild(process.execPath, ['-e', 'console.log("done")'], { cwd: import.meta.dirname, timeoutMs: 30_000 });
    expect(r).toMatchObject({ code: 0, stdout: ['done'] });
  });
});

import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { spawnInheritWithin } from '../../../src/services/reseal-plan.mts';

describe('spawnInheritWithin', () => {
  it('stops a stuck command with secrets.reseal.timeout when its budget runs out', async () => {
    const started = performance.now();
    const run = spawnInheritWithin(200)(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: tmpdir(), env: { PATH: process.env.PATH ?? '' } });
    await expect(run).rejects.toMatchObject({ code: 'secrets.reseal.timeout' });
    // The stub never ends: an end well before the test limit proves the budget stopped it.
    expect(performance.now() - started).toBeLessThan(30_000);
  });
});

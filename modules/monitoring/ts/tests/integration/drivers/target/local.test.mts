import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { spawnRunnerWithin } from '../../../../src/drivers/target/local.mts';

describe('spawnRunnerWithin', () => {
  it('stops a stuck command with monitoring.target.timeout when its budget runs out', async () => {
    const started = performance.now();
    await expect(spawnRunnerWithin(200)('sleep', ['60'], { cwd: tmpdir() })).rejects.toMatchObject({ code: 'monitoring.target.timeout' });
    // The stub sleeps 60 s: an end well before that proves the budget stopped it, also under load.
    expect(performance.now() - started).toBeLessThan(30_000);
  });
});

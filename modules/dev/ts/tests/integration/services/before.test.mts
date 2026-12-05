import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { runBefore } from '../../../src/services/before.mts';

describe('runBefore', () => {
  it('stops a stuck command with dev.before.timeout when its budget runs out', async () => {
    const lines: string[] = [];
    const steps = [{ step: { name: 'stuck', cmd: 'exec sleep 60', cwd: '.' }, env: { PATH: process.env.PATH ?? '' } }];
    const started = performance.now();
    const run = runBefore(steps, { root: tmpdir(), out: (l) => lines.push(l), err: (l) => lines.push(l), signal: new AbortController().signal, timeoutMs: 200 });
    await expect(run).rejects.toMatchObject({ code: 'dev.before.timeout', context: { name: 'stuck', timeoutMs: 200 } });
    // The stub sleeps 60 s: an end well before that proves the budget stopped it, also under load.
    expect(performance.now() - started).toBeLessThan(30_000);
  });
});

import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { runTool } from '../../../src/services/process.mts';
import { ended, pidIn, scratch } from '../../support/stubs.mts';

const run = promisify(execFile);

describe('runTool', () => {
  it('stops a stuck command with tunnel.timeout when its budget runs out', async () => {
    const spec = { driver: 'stub', binary: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], env: {}, timeoutMs: 200 };
    const started = performance.now();
    await expect(runTool(spec)).rejects.toMatchObject({ code: 'tunnel.timeout' });
    // The stub never ends: an end well before the test limit proves the budget stopped it.
    expect(performance.now() - started).toBeLessThan(30_000);
  });
});

describe('exit hook', () => {
  it('stops the tool process group when the process exits without close()', async () => {
    const s = await scratch();
    const script = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'exit-hook.mts');
    const { stdout } = await run(process.execPath, ['--import', 'tsx', script, s.pidFile], { cwd: import.meta.dirname });
    const tool = Number(stdout.trim());
    expect(tool).toBeGreaterThan(0);
    expect(await ended(tool)).toBe(true);
    expect(await ended(await pidIn(s.pidFile))).toBe(true);
  });
});

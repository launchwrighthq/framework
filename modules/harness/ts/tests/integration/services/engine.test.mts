import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { harnessCommand } from '../../../src/commands/harness.command.mts';
import { runEngine } from '../../../src/services/engine.mts';

describe('runEngine', () => {
  it('stops a stuck engine with harness.engine.timeout when its budget runs out', async () => {
    const packageDir = await tmpDir();
    await mkdir(join(packageDir, 'bin'));
    // The interpreter is bash, so `bin/ah` is a stuck stub script, not the engine.
    await writeFile(join(packageDir, 'bin', 'ah'), 'exec sleep 60\n');
    const started = performance.now();
    const run = (): number => runEngine({ packageDir, root: packageDir, out: () => undefined, err: () => undefined, python: 'bash', timeoutMs: 200 }, ['check']);
    expect(run).toThrow(expect.objectContaining({ code: 'harness.engine.timeout' }));
    // The stub sleeps 60 s: an end well before that proves the budget stopped it, also under load.
    expect(performance.now() - started).toBeLessThan(30_000);
  });

  it('gives lw harness the budget of config key harness.engineTimeoutMs', async () => {
    const packageDir = await tmpDir();
    await mkdir(join(packageDir, 'bin'));
    await writeFile(join(packageDir, 'bin', 'ah'), 'exec sleep 60\n');
    const err: string[] = [];
    const code = await harnessCommand.run(['selftest'], { cwd: packageDir, packageDir, python: 'bash', config: { engineTimeoutMs: 200 }, out: () => undefined, err: (l) => err.push(l) });
    expect(code).toBe(1);
    expect(err.join('\n')).toContain('200');
  });
});

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectEnv } from '../../../src/commands/python.mts';
import { fixtureCopy } from '../../support/cli.mts';

describe('projectEnv', () => {
  it('gives the script the values of the local env file that dev.envFiles names', async () => {
    const config = "import { defineConfig } from '@launchwrighthq/kernel';\nexport default defineConfig({ name: 'gpuproject', dev: { envFiles: { local: 'gpu.env' } } });\n";
    const root = await fixtureCopy('lw-gpu-fixture', [], config);
    await writeFile(join(root, 'gpu.env'), 'LW_GPU_TEST_VALUE=from-file\n');
    const env = await projectEnv(root);
    expect(env['LW_GPU_TEST_VALUE']).toBe('from-file');
    expect(env['PATH']).toBe(process.env['PATH']);
  });
});

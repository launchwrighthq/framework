import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectEnv, pythonCommandSpecs } from '../../../src/commands/python.mts';
import { setEnvFlag } from '../../../src/loader.mts';
import { fixtureCopy } from '../../support/cli.mts';

const KEY = 'LW_GPU_TEST_VALUE';

/** A project whose env files each give `KEY` the name of the file. */
async function project(name: string): Promise<string> {
  const config = "import { defineConfig } from '@launchwrighthq/kernel';\nexport default defineConfig({ name: 'gpuproject', dev: { envFiles: { local: 'gpu.env', named: 'gpu.{name}.env' } } });\n";
  const root = await fixtureCopy(name, [], config);
  await writeFile(join(root, 'gpu.env'), `${KEY}=from-local\n`);
  await writeFile(join(root, 'gpu.staging.env'), `${KEY}=from-staging\n`);
  await writeFile(join(root, '.env.ci'), `# Operator\n${KEY}=from-operator\n${KEY}_STAGING=from-operator-staging\n`);
  return root;
}

describe('projectEnv', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    setEnvFlag(undefined);
  });

  it('gives the script the values of the local env file that dev.envFiles names', async () => {
    const env = await projectEnv(await project('lw-gpu-fixture'));
    expect(env[KEY]).toBe('from-local');
    expect(env['PATH']).toBe(process.env['PATH']);
  });

  it('gives the script the values of the env file of lw --env', async () => {
    const root = await project('lw-gpu-named');
    setEnvFlag('staging');
    expect((await projectEnv(root))[KEY]).toBe('from-staging');
  });

  it('keeps a value of the shell over the env file', async () => {
    const root = await project('lw-gpu-shell');
    vi.stubEnv(KEY, 'from-shell');
    expect((await projectEnv(root))[KEY]).toBe('from-shell');
  });

  it('fails for a named environment without its env file', async () => {
    const root = await project('lw-gpu-missing');
    setEnvFlag('production');
    await expect(projectEnv(root)).rejects.toThrow(/cannot read the project env: The env file \S*gpu\.production\.env does not exist/);
  });

  it('gives the operator keys of the environment in place of the env file', async () => {
    const root = await project('lw-gpu-operator');
    expect((await projectEnv(root, 'operator'))[KEY]).toBe('from-operator');
    setEnvFlag('staging');
    expect((await projectEnv(root, 'operator'))[KEY]).toBe('from-operator-staging');
  });
});

describe('pythonCommandSpecs', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    setEnvFlag(undefined);
  });

  it('gives lw fleet the config sections of the env file of lw --env', async () => {
    const config = `import { defineConfig } from '@launchwrighthq/kernel';\nexport default defineConfig({ name: 'gpuproject', dev: { envFiles: { local: 'gpu.env', named: 'gpu.{name}.env' } }, modules: { gpu: { mark: process.env.${KEY} ?? 'none' } } });\n`;
    const root = await fixtureCopy('lw-gpu-sections', ['gpu'], config);
    await writeFile(join(root, 'gpu.staging.env'), `${KEY}=from-staging\n`);
    setEnvFlag('staging');
    const files: string[] = [];
    const { specs } = await pythonCommandSpecs(root, new Set(), {
      spawner: async (_cmd, args) => {
        files.push(await readFile(args[args.indexOf('--config') + 1] as string, 'utf8'));
        return 0;
      },
    });
    expect(await specs.find((s) => s.name === 'fleet')?.run(['status'], {})).toBe(0);
    expect(files).toEqual([expect.stringContaining('mark = "from-staging"')]);
  });
});

import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadProject } from '../../src/loader.mts';
import { CliError } from '../../src/registry.mts';

const VARS = { LW_VERSION: '1.4.0', LW_RELEASE: '1842-a1b2c3d', LW_COMMIT: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', LW_BUILT_AT: '2026-11-20T10:31:07Z' };

async function project(config = "export default { name: 'stamped' };\n"): Promise<string> {
  const root = await realpath(await tmpDir());
  await writeFile(join(root, 'launchwright.config.ts'), config);
  return root;
}

function stubVars(vars: Partial<typeof VARS>): void {
  for (const name of Object.keys(VARS)) vi.stubEnv(name, vars[name as keyof typeof VARS] ?? '');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('loadProject', () => {
  it('fills section stamp from the four LW_* variables', async () => {
    const root = await project();
    stubVars(VARS);
    expect((await loadProject(root, 'local')).sections['stamp']).toEqual({ version: '1.4.0', release: '1842-a1b2c3d', commit: VARS.LW_COMMIT, builtAt: VARS.LW_BUILT_AT });
  });

  it('fills section stamp from VERSION at the root with release dev when no variable is set', async () => {
    const root = await project();
    await writeFile(join(root, 'VERSION'), '0.4.0\n');
    stubVars({});
    expect((await loadProject(root, 'local')).sections['stamp']).toMatchObject({ version: '0.4.0', release: 'dev', commit: null });
  });

  it('refuses a stamp key in launchwright.config.ts with kernel.config.stamp', async () => {
    const root = await project("export default { name: 'stamped', stamp: { release: '1-abcdef0' } };\n");
    const err = await loadProject(root, 'local').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(CliError);
    expect((err as CliError).cause).toMatchObject({ code: 'kernel.config.stamp', context: { key: 'stamp' } });
  });

  it('refuses a bad LW_RELEASE with kernel.stamp.invalid', async () => {
    const root = await project();
    stubVars({ ...VARS, LW_RELEASE: 'latest' });
    const err = await loadProject(root, 'local').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect((err as CliError).cause).toMatchObject({ code: 'kernel.stamp.invalid', context: { variable: 'LW_RELEASE' } });
  });

  it('evaluates the config with the given vars and gives process.env back', async () => {
    const root = await project("export default { name: 'vars', modules: { ops: { key: process.env.LW_LOADER_KEY } } };\n");
    stubVars(VARS);
    const loaded = await loadProject(root, 'local', { vars: { ...process.env, LW_LOADER_KEY: 'from-the-file', LW_RELEASE: '1900-b1b2c3d' } });
    expect({ ops: loaded.sections['ops'], release: (loaded.sections['stamp'] as { release: string }).release, after: process.env['LW_LOADER_KEY'] }).toEqual({
      ops: { key: 'from-the-file' },
      release: '1900-b1b2c3d',
      after: undefined,
    });
  });

  it('gives process.env back when the config throws under the given vars', async () => {
    const root = await project("if (process.env.LW_LOADER_KEY) throw new Error('config refused'); export default { name: 'vars' };\n");
    const err = await loadProject(root, 'local', { vars: { LW_LOADER_KEY: 'from-the-file' } }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect({ message: (err as CliError).message, after: process.env['LW_LOADER_KEY'], path: typeof process.env['PATH'] }).toEqual({
      message: expect.stringContaining('config refused') as unknown as string,
      after: undefined,
      path: 'string',
    });
  });

  it('gives an app with no modules list only the modules with a package for its runtime', async () => {
    const apps = "{ api: { runtime: 'node' }, worker: { runtime: 'python' }, console: { runtime: 'web', servedBy: 'api' } }";
    const root = await project(`export default { name: 'apps', modules: { queue: {}, api: {}, weights: {} }, apps: ${apps} };\n`);
    stubVars(VARS);
    const resolved = (await loadProject(root, 'local')).sections['apps'] as Array<{ name: string; modules: string[] }>;
    expect(resolved.map((a) => [a.name, a.modules])).toEqual([
      ['api', ['queue', 'api']],
      ['worker', ['queue', 'weights']],
      ['console', []],
    ]);
  });
});

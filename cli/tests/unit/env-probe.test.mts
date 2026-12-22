import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { envMarker } from '@launchwrighthq/kernel';
import { probeProjectEnv } from '../../src/env-probe.mts';
import { CliError } from '../../src/registry.mts';

async function project(config: string): Promise<string> {
  const root = await realpath(await tmpDir());
  await writeFile(join(root, 'launchwright.config.ts'), config);
  return root;
}

const declared = (name: string): boolean => name === 'QUEUE_URL';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('probeProjectEnv', () => {
  it('reads a declared key as a marker and an undeclared key as unset', async () => {
    vi.stubEnv('QUEUE_URL', 'amqp://probe-real-value');
    vi.stubEnv('PROBE_UNDECLARED', 'undeclared-real-value');
    const root = await project("export default { modules: { queue: { url: process.env.QUEUE_URL, other: process.env.PROBE_UNDECLARED ?? 'unset' } } };\n");
    const probe = await probeProjectEnv(root, declared, ['QUEUE_URL']);
    expect(probe.config).toEqual({ modules: { queue: { url: envMarker(0), other: 'unset' } } });
    expect(probe.keys).toEqual(['QUEUE_URL']);
    expect(probe.readByProject).toEqual(['PROBE_UNDECLARED']);
  });

  it('keeps the env of the CLI process unchanged when the config writes to it', async () => {
    const before = process.env;
    const root = await project("process.env.PROBE_WRITTEN = 'from-config';\nexport default { name: Object.keys(process.env).join(',') };\n");
    const probe = await probeProjectEnv(root, declared, ['QUEUE_URL']);
    expect(probe.config).toEqual({ name: 'QUEUE_URL' });
    expect(process.env).toBe(before);
    expect(process.env['PROBE_WRITTEN']).toBeUndefined();
  });

  it('leaves out each function of the config', async () => {
    const root = await project("export default { name: 'p', hook: () => 1, list: [1, () => 2] };\n");
    expect((await probeProjectEnv(root, declared, [])).config).toEqual({ name: 'p', list: [1, undefined] });
  });

  it('throws CliError that names the config when the config throws', async () => {
    const root = await project("throw new Error('config broke');\n");
    await expect(probeProjectEnv(root, declared, [])).rejects.toThrowError(CliError);
    await expect(probeProjectEnv(root, declared, [])).rejects.toThrowError(/launchwright\.config\.ts with env markers: config broke/);
  });
});

import { utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cachedCommands, poolNames, surfaceNames, writeCompletionData } from '../../src/project-data.mts';
import { temp } from '../support/cli.mts';

const CLI = { commands: { 'acme svc': { app: 'reports', command: 'acme-svc' } } };

async function project(): Promise<string> {
  const root = await temp();
  await writeFile(join(root, 'launchwright.config.ts'), 'export default {};\n');
  return root;
}

describe('cachedCommands', () => {
  it('reads the commands of the last config load as fresh', async () => {
    const root = await project();
    await writeCompletionData(root, { cli: CLI, dev: { surfaces: { api: {} } } });
    expect(await cachedCommands(root)).toEqual({ fresh: true, commands: [{ name: 'acme svc', app: 'reports', command: 'acme-svc' }] });
    expect(await surfaceNames(root)).toEqual(['api']);
  });

  it('marks the commands stale after the config file changes', async () => {
    const root = await project();
    await writeCompletionData(root, { cli: CLI });
    const later = new Date(Date.UTC(2030, 0, 1));
    await utimes(join(root, 'launchwright.config.ts'), later, later);
    expect((await cachedCommands(root)).fresh).toBe(false);
  });

  it('marks a project with no config load as stale with no commands', async () => {
    expect(await cachedCommands(await project())).toEqual({ fresh: false, commands: [] });
  });
});

describe('poolNames', () => {
  it('reads the inline pools and the pools of the plan file, sorted', async () => {
    const root = await project();
    await writeFile(join(root, 'fleet.toml'), '[pools.vision]\nmax = 1\n');
    await writeCompletionData(root, { gpu: { plan: { pools: { speech: {} } }, planFile: 'fleet.toml' } });
    expect(await poolNames(root)).toEqual(['speech', 'vision']);
  });

  it('reads the pools of the gpu section under modules', async () => {
    const root = await project();
    await writeCompletionData(root, { modules: { gpu: { plan: { pools: { asr: {} } } } } });
    expect(await poolNames(root)).toEqual(['asr']);
  });

  it('gives the inline pools when the plan file is broken TOML', async () => {
    const root = await project();
    await writeFile(join(root, 'fleet.toml'), '[pools.vision\n');
    await writeCompletionData(root, { gpu: { plan: { pools: { speech: {} } }, planFile: 'fleet.toml' } });
    expect(await poolNames(root)).toEqual(['speech']);
  });

  it('gives no pools for a project without the gpu section', async () => {
    const root = await project();
    await writeCompletionData(root, {});
    expect(await poolNames(root)).toEqual([]);
  });
});

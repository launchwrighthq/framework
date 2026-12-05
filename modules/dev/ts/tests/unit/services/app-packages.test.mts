import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contextApps, devApps, modulePackages } from '../../../src/index.mts';
import { tempDir } from '../../support/project.mts';

const MANIFEST = (name: string, languages: string[]) => `name = "${name}"\nsummary = "A module"\nlanguages = ${JSON.stringify(languages)}\n`;

/** A package folder with a package.json and a module.toml. */
async function writePackage(dir: string, name: string, languages: string[]): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), '{}\n');
  await writeFile(join(dir, 'module.toml'), MANIFEST(name, languages));
}

/**
 * A project with module queue (ts and py) linked from a framework checkout at the root, and
 * module telegram (ts only) as a release package of app api. Module gpu has no package.
 */
async function project(): Promise<string> {
  const root = await tempDir();
  const checkout = join(root, 'framework', 'modules', 'queue');
  await mkdir(join(checkout, 'ts'), { recursive: true });
  await writeFile(join(checkout, 'ts', 'package.json'), '{}\n');
  await writeFile(join(checkout, 'module.toml'), MANIFEST('queue', ['ts', 'py']));
  await mkdir(join(root, 'node_modules', '@launchwrighthq'), { recursive: true });
  await symlink(join(checkout, 'ts'), join(root, 'node_modules', '@launchwrighthq', 'queue'));
  await writePackage(join(root, 'apps', 'api', 'node_modules', '@launchwrighthq', 'telegram'), 'telegram', ['ts']);
  await mkdir(join(root, 'apps', 'ai'), { recursive: true });
  return root;
}

const CONFIG = {
  modules: { queue: {}, telegram: {}, gpu: {} },
  apps: { api: { runtime: 'node' as const }, ai: { runtime: 'python' as const }, console: { runtime: 'web' as const, servedBy: 'api' } },
};

describe('modulePackages', () => {
  it('gives an app without a modules list only the modules with a package for its runtime', async () => {
    const root = await project();
    const apps = devApps(CONFIG, await modulePackages(root, CONFIG));
    expect(apps.map((a) => [a.name, a.modules])).toEqual([
      ['api', ['queue', 'telegram']],
      ['ai', ['queue']],
      ['console', []],
    ]);
  });

  it('reads no manifest when every app lists its modules', async () => {
    const asked: string[] = [];
    const config = { modules: { queue: {} }, apps: { ai: { runtime: 'python' as const, modules: ['queue'] }, web: { runtime: 'web' as const, servedBy: 'ai' } } };
    const opts = await modulePackages('/nowhere', config, async (m) => {
      asked.push(m);
      return null;
    });
    expect([opts, asked]).toEqual([{}, []]);
  });
});

describe('contextApps', () => {
  it('takes the hasPackage rule of the context before the module manifests', async () => {
    const root = await project();
    const apps = await contextApps({ root, appPackages: { hasPackage: (m) => m === 'gpu' } }, CONFIG);
    expect(apps.find((a) => a.name === 'ai')?.modules).toEqual(['gpu']);
    expect((await contextApps({ root }, CONFIG)).find((a) => a.name === 'ai')?.modules).toEqual(['queue']);
  });
});

import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { findKitApp, flatPlugins, keptPlugin, sharedConfig } from '../../../../src/ui/services/kit-app.mts';
import { writeFiles } from '../../../support/lab-project.mts';

const ENV = { command: 'build', mode: 'production', isSsrBuild: false, isPreview: false } as const;

/** A config file whose plugins are bare objects with these names. */
function config(names: readonly string[], extra = ''): string {
  return `export default { ${extra}plugins: [${names.map((n) => `{ name: ${JSON.stringify(n)} }`).join(', ')}] };\n`;
}

async function project(): Promise<string> {
  const root = await tmpDir();
  await writeFiles(root, {
    'apps/client/vite.config.mjs': config(['solid', 'lw-build:client-entries', 'lw-build:document-budget:index.html'], "base: '/app/', define: { X: '1' }, "),
    'apps/console/vite.config.mjs': config(['vite:react-babel', 'lw-partners-spend-import-assets', 'lw-build:stamp']),
  });
  return root;
}

const APPS = ['apps/missing/vite.config.mjs', 'apps/client/vite.config.mjs', 'apps/console/vite.config.mjs'];

describe('findKitApp', () => {
  it('takes the first existing app whose plugins render the kit and drops the skipped plugins', async () => {
    const root = await project();
    const solid = await findKitApp(root, APPS, 'solid', ENV);
    expect(solid.configFile).toBe(`${root}/apps/client/vite.config.mjs`);
    expect((solid.config.plugins as Array<{ name: string }>).map((p) => p.name)).toEqual(['solid']);
    const react = await findKitApp(root, APPS, 'react', ENV);
    expect(react.appDir).toBe(`${root}/apps/console`);
    expect((react.config.plugins as Array<{ name: string }>).map((p) => p.name)).toEqual(['vite:react-babel', 'lw-build:stamp']);
  });

  it('refuses a kit that no app renders with lab.kit.app and names each app', async () => {
    const root = await project();
    await expect(findKitApp(root, ['apps/console/vite.config.mjs'], 'solid', ENV)).rejects.toMatchObject({
      code: 'lab.kit.app',
      message: expect.stringContaining('apps/console/vite.config.mjs (react)'),
    });
  });
});

describe('sharedConfig', () => {
  it('keeps the app keys and leaves out the keys that the caller sets', async () => {
    const root = await project();
    const app = await findKitApp(root, APPS, 'solid', ENV);
    expect(sharedConfig(app)).toEqual({ define: { X: '1' } });
  });
});

describe('flatPlugins', () => {
  it('flattens nested lists and promises and leaves out empty entries', async () => {
    const a = { name: 'a' };
    const b = { name: 'b' };
    expect(await flatPlugins([a, [Promise.resolve([b]), false, null], undefined])).toEqual([a, b]);
  });
});

describe('keptPlugin', () => {
  it('drops the document budget of any document and keeps the bundle stamp', () => {
    expect(keptPlugin({ name: 'lw-console:loader' })).toBe(false);
    expect(keptPlugin({ name: 'lw-build:document-budget:mini/index.html' })).toBe(false);
    expect(keptPlugin({ name: 'lw-build:stamp' })).toBe(true);
  });
});

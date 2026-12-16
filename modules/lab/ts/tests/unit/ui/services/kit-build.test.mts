import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import type { KitAppConfig } from '../../../../src/ui/services/kit-app.mts';
import { buildKit, type KitBuildOptions, kitBuildConfig, labKitBuildPlugin } from '../../../../src/ui/services/kit-build.mts';
import { KIT_ENTRY_URL } from '../../../../src/ui/services/kit-mount.mts';

const APP: KitAppConfig = {
  configFile: '/repo/apps/console/vite.config.ts',
  appDir: '/repo/apps/console',
  config: { base: '/admin/', root: 'src', define: { X: '1' }, build: { outDir: 'dist' }, plugins: [{ name: 'vite:react-babel' }], resolve: { dedupe: ['react'] } },
};

const OPTIONS: KitBuildOptions = { root: '/repo', kit: 'react', apps: ['apps/console/vite.config.ts'], theme: 'default', css: [], base: '/framework/kit/react/', out: '/repo/dist/kit/react' };

type Hook = (id: string) => unknown;

describe('kitBuildConfig', () => {
  it('builds the Kit page of the app folder under the base into the output folder', () => {
    const config = kitBuildConfig(APP, OPTIONS);
    expect(config).toMatchObject({
      configFile: false,
      root: '/repo/apps/console',
      base: '/framework/kit/react/',
      mode: 'production',
      cacheDir: '/repo/node_modules/.vite/lab-kit-react',
      resolve: { dedupe: ['react'] },
      define: { X: '1', global: 'globalThis' },
      build: { outDir: '/repo/dist/kit/react', emptyOutDir: true, rolldownOptions: { input: '/repo/apps/console/~kit/index.html' } },
    });
    expect((config.plugins as Plugin[]).map((p) => p.name)).toEqual(['launchwright:lab-kit-build', 'vite:react-babel']);
  });
});

describe('labKitBuildPlugin', () => {
  const page = '/repo/apps/console/~kit/index.html';
  const plugin = labKitBuildPlugin({ root: '/repo', kit: 'react', theme: 'default', css: [], appDir: '/repo/apps/console' }, page);

  it('resolves the page and the entry URL of the page with no file on disk', () => {
    const resolveId = plugin.resolveId as Hook;
    expect(resolveId(page)).toBe(page);
    expect(resolveId(KIT_ENTRY_URL)).toBe('\0virtual:lab-kit');
    expect(resolveId('/repo/apps/console/src/main.tsx')).toBeUndefined();
  });

  it('loads a page that imports the entry by its URL and has no reload on error', () => {
    const html = (plugin.load as Hook)(page) as string;
    expect(html).toContain(`<script type="module" src="${KIT_ENTRY_URL}"></script>`);
    expect(html).not.toContain('onerror');
  });
});

describe('buildKit', () => {
  it('refuses an output folder that holds the project with lab.kit.out', async () => {
    const root = await tmpDir();
    await expect(buildKit({ ...OPTIONS, root: join(root, 'project'), out: root })).rejects.toMatchObject({ code: 'lab.kit.out' });
  });
});

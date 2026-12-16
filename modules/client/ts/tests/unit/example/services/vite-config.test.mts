import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { DEMO_ENTRY_URL } from '../../../../src/example/services/entry.mts';
import { type DemoPlugin, demoViteConfig, keptPlugin, readFixtures } from '../../../../src/example/services/vite-config.mts';

const ENTRY = { name: 'client', app: 'apps/client', kit: 'solid' as const, base: '/app/', apiPattern: '^/me$', platforms: ['web', 'telegram'] };
const FIXTURE = { method: 'GET', path: '/me', query: '', status: 200, body: { displayName: 'Demo Member' } };
const VITE = dirname(createRequire(import.meta.url).resolve('vite/package.json'));

async function put(root: string, file: string, text = ''): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}

/**
 * A project whose client app has a Vite config with a generated-entries plugin and an own plugin,
 * one page, a recorded answer, the project's Vite and a stub of the default theme.
 */
async function project(): Promise<string> {
  const root = await tmpDir();
  const config = `export default { plugins: [{ name: 'lw-build:client-entries' }, [{ name: 'keep-me' }], false], define: { APP_FLAG: '1' }, build: { outDir: 'x' }, environments: { ssr: {} } };\n`;
  await put(root, 'apps/client/vite.config.mts', config);
  await put(root, 'apps/client/index.html', '<html><body><!--ssr-body--><!--ssr-scripts--></body></html>');
  await put(root, 'apps/client/src/pages/home.page.tsx');
  await put(root, 'examples/client/fixtures/GET__me.json', `${JSON.stringify(FIXTURE)}\n`);
  await put(root, 'node_modules/@launchwrighthq/theme-default/package.json', JSON.stringify({ name: '@launchwrighthq/theme-default', exports: { './theme.css': './css/theme.css' } }));
  await put(root, 'node_modules/@launchwrighthq/theme-default/css/theme.css', ':root{}');
  await symlink(VITE, join(root, 'node_modules', 'vite'), 'dir');
  return root;
}

function hook(plugin: DemoPlugin | undefined, name: string): (...args: unknown[]) => unknown {
  return plugin?.[name] as (...args: unknown[]) => unknown;
}

describe('demoViteConfig', () => {
  it('keeps the app plugins after the demo plugin and builds one document', async () => {
    const root = await project();
    const appDir = join(root, 'apps/client');
    const config = await demoViteConfig({ root, entry: ENTRY, fixturesDir: join(root, 'examples/client/fixtures'), base: '/app/' });
    expect((config.plugins as DemoPlugin[]).map((p) => p.name)).toEqual(['lw-client:demo', 'keep-me']);
    expect(config).toMatchObject({ configFile: false, root: appDir, appType: 'spa', mode: 'production', define: { global: 'globalThis', APP_FLAG: '1' } });
    expect(config.build).toEqual({ rolldownOptions: { input: join(appDir, 'index.html') } });
    expect(config.environments).toBeUndefined();
  });

  it('serves the demo entry with the pages, the fixtures and the theme', async () => {
    const root = await project();
    const config = await demoViteConfig({ root, entry: ENTRY, fixturesDir: join(root, 'examples/client/fixtures'), base: '/app/' });
    const demo = (config.plugins as DemoPlugin[])[0];
    const id = hook(demo, 'resolveId')(DEMO_ENTRY_URL);
    const source = String(await hook(demo, 'load')(id));
    expect(source).toContain(`import "${join(root, 'node_modules/@launchwrighthq/theme-default/css/theme.css')}";`);
    expect(source).toContain(`"home": () => import("${join(root, 'apps/client/src/pages/home.page.tsx')}"),`);
    expect(source).toContain(`fixtures: [${JSON.stringify(FIXTURE)}]`);
    expect(source).toContain('platforms: ["web","telegram"]');
  });

  it('refuses an app that resolves no default theme', async () => {
    const root = await tmpDir();
    await put(root, 'apps/client/vite.config.mts', 'export default {};\n');
    await put(root, 'apps/client/src/pages/home.page.tsx');
    await put(root, 'examples/client/fixtures/GET__me.json', JSON.stringify(FIXTURE));
    await mkdir(join(root, 'node_modules'), { recursive: true });
    await symlink(VITE, join(root, 'node_modules', 'vite'), 'dir');
    await expect(demoViteConfig({ root, entry: ENTRY, fixturesDir: join(root, 'examples/client/fixtures'), base: '/' })).rejects.toMatchObject({ code: 'client.example.theme' });
  });
});

describe('keptPlugin', () => {
  it('drops the generated entries, the bundle checks and the service worker', () => {
    const names = ['lw-build:client-entries', 'lw-build:document-budget', 'launchwright:precache-service-worker', 'lw-build:stamp', 'solid'];
    expect(names.filter((name) => keptPlugin({ name }))).toEqual(['lw-build:stamp', 'solid']);
  });
});

describe('readFixtures', () => {
  it('refuses an example with no fixture folder', async () => {
    await expect(readFixtures(join(await tmpDir(), 'none'), 'client')).rejects.toMatchObject({ code: 'client.example.fixtures' });
  });
});

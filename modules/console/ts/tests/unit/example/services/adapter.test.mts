// The example adapter of kind `console`: its default export and the Vite config of a demo build.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import type { Plugin, UserConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import adapter, { consoleExample } from '../../../../src/example/index.mts';
import { DEMO_DATA } from '../../../../src/vite/index.mts';

const ME = { method: 'GET', path: '/v1/console/me', query: '', status: 200, body: { permissions: ['console.enter'] } };
const ENTRY = { name: 'admin', app: 'apps/console' };

describe('consoleExample', () => {
  it('is the default export with kind console and both adapter calls', () => {
    expect(adapter).toBe(consoleExample);
    expect(adapter.kind).toBe('console');
    expect(typeof adapter.routes).toBe('function');
    expect(typeof adapter.viteConfig).toBe('function');
  });

  it('gives the app folder and the demo plugin with the base and the fixtures', async () => {
    const root = await tmpDir();
    const fixturesDir = await tmpDir();
    await writeFile(join(fixturesDir, 'GET__v1__console__me.json'), JSON.stringify(ME));
    const config = await consoleExample.viteConfig({ root, entry: ENTRY, fixturesDir, base: '/examples/admin/' });
    expect(config.root).toBe(join(root, 'apps/console'));
    expect(config.configLoader).toBe('runner');
    const [plugin] = config.plugins as Plugin[];
    expect(plugin?.name).toBe('lw-console:demo');
    const define = (plugin?.config as { handler: () => UserConfig }).handler().define as Record<string, string>;
    expect(JSON.parse(define[DEMO_DATA] as string)).toEqual({ base: '/examples/admin/', fixtures: [ME] });
  });

  it('refuses a build before the fixtures are recorded', async () => {
    const root = await tmpDir();
    await expect(consoleExample.viteConfig({ root, entry: ENTRY, fixturesDir: join(root, 'examples/admin/fixtures'), base: '/' })).rejects.toMatchObject({ code: 'console.example.fixtures' });
  });
});

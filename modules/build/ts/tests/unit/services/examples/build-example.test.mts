import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import type { InlineConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { buildExample, exampleViteConfig } from '../../../../src/services/examples/build-example.mts';
import { makeAdapter, makeExampleEntry } from '../../../support/examples.mts';

/** A build call that writes `index.html` into the output folder of the config, and keeps the config. */
function fakeBuild(): { configs: InlineConfig[]; build: (config: InlineConfig) => Promise<void> } {
  const configs: InlineConfig[] = [];
  return {
    configs,
    async build(config) {
      configs.push(config);
      const out = config.build?.outDir as string;
      await mkdir(out, { recursive: true });
      await writeFile(join(out, 'index.html'), '<div id="app"></div>');
    },
  };
}

describe('exampleViteConfig', () => {
  it('sets the base, the output folder and no env file over the adapter config', async () => {
    const adapter = makeAdapter([]);
    const seen: unknown[] = [];
    adapter.viteConfig = async (ctx) => {
      seen.push(ctx);
      return { root: '/project/apps/console', base: '/ignored/', envDir: '/project', build: { sourcemap: true } };
    };
    const entry = makeExampleEntry();
    const config = await exampleViteConfig({ root: '/project', entry, adapter, outDir: '/project/dist/examples/admin', base: '/framework/examples/admin/' });
    expect(config).toEqual({
      root: '/project/apps/console',
      base: '/framework/examples/admin/',
      envDir: false,
      build: { sourcemap: true, outDir: '/project/dist/examples/admin', emptyOutDir: true },
    });
    expect(seen).toEqual([{ root: '/project', entry, fixturesDir: '/project/examples/admin/fixtures', base: '/framework/examples/admin/' }]);
  });

  it('takes the app folder as the root when the adapter sets none', async () => {
    const config = await exampleViteConfig({ root: '/project', entry: makeExampleEntry(), adapter: makeAdapter([]), outDir: '/out', base: '/' });
    expect(config.root).toBe('/project/apps/console');
  });
});

describe('buildExample', () => {
  it('builds into dist/examples/<name> with the entry base and copies index.html to 404.html', async () => {
    const root = await tmpDir();
    const fake = fakeBuild();
    const out = await buildExample({ root, entry: makeExampleEntry({ base: '/demo/' }), adapter: makeAdapter([]), build: fake.build });
    expect(out).toBe(join(root, 'dist', 'examples', 'admin'));
    expect(fake.configs.map((c) => c.base)).toEqual(['/demo/']);
    expect(await readFile(join(out, '404.html'), 'utf8')).toBe('<div id="app"></div>');
  });

  it('takes the output folder and the base of the options', async () => {
    const root = await tmpDir();
    const fake = fakeBuild();
    const out = await buildExample({ root, entry: makeExampleEntry(), adapter: makeAdapter([]), build: fake.build, out: 'site/admin', base: '/framework/examples/admin/' });
    expect(out).toBe(join(root, 'site', 'admin'));
    expect(fake.configs.map((c) => c.base)).toEqual(['/framework/examples/admin/']);
  });

  it('throws build.example.build with the cause when Vite fails', async () => {
    const build = async (): Promise<void> => {
      throw new Error('unresolved import');
    };
    await expect(buildExample({ root: await tmpDir(), entry: makeExampleEntry(), adapter: makeAdapter([]), build })).rejects.toMatchObject({
      code: 'build.example.build',
      message: 'Example admin did not build: unresolved import',
    });
  });

  it('throws build.example.build when the build writes no index.html', async () => {
    const build = async (): Promise<void> => undefined;
    await expect(buildExample({ root: await tmpDir(), entry: makeExampleEntry(), adapter: makeAdapter([]), build })).rejects.toMatchObject({ code: 'build.example.build' });
  });
});

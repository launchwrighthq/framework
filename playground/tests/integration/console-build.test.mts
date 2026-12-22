// A build of the playground console with the pages of its enabled modules: each page is a chunk of
// its own, and a module that the config leaves out has none.
import { basename, join } from 'node:path';
import { consolePreset } from '@launchwrighthq/build';
import { enabledModules, pageDiscovery } from '@launchwrighthq/console/vite';
import { spendImportAssets } from '@launchwrighthq/partners/vite';
import { tmpDir } from '@launchwrighthq/testing';
import { build, type InlineConfig, mergeConfig, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import config from '../../launchwright.config.ts';

/** The playground root. The gate runs Vitest from it. */
const APP = join(process.cwd(), 'apps', 'console');

/** The names of the page files in the built console, and of those that are a chunk of their own. */
async function builtPages(modules: ReadonlySet<string>): Promise<{ all: Set<string>; own: Set<string> }> {
  const all = new Set<string>();
  const own = new Set<string>();
  const recorder: Plugin = {
    name: 'test-pages',
    generateBundle(_o, bundle) {
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue;
        for (const id of out.moduleIds.filter((name) => name.endsWith('.page.tsx'))) all.add(basename(id));
        if (out.isDynamicEntry && out.facadeModuleId !== null) own.add(basename(out.facadeModuleId));
      }
    },
  };
  const preset = consolePreset({ outDir: await tmpDir(), budget: false });
  await build(mergeConfig(preset, { root: APP, configFile: false, logLevel: 'silent', plugins: [pageDiscovery({ modules: [...modules] }), spendImportAssets(), recorder] } satisfies InlineConfig));
  return { all, own };
}

describe('the playground console build', () => {
  it('has no chunk of the webhooks page with webhooks off, and keeps the pages of the other modules', async () => {
    const modules = Object.fromEntries(Object.entries(config.modules as Record<string, unknown>).filter(([name]) => name !== 'webhooks'));
    const pages = await builtPages(enabledModules({ ...config, modules }));
    expect(pages.all.has('webhooks.page.tsx')).toBe(false);
    expect([...pages.own]).toEqual(expect.arrayContaining(['users.page.tsx', 'broadcasts.page.tsx', 'notes.page.tsx']));
  });

  it('has a chunk of the webhooks page with the config of the playground', async () => {
    const pages = await builtPages(enabledModules({ ...config }));
    expect(pages.own.has('webhooks.page.tsx')).toBe(true);
  });
});

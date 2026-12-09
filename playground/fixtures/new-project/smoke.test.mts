// The first test of a project that `lw new` made. The new-project test copies it to
// `apps/api/tests/integration/` of the project. The config parses, each module package of
// `package.json` loads and exports its provider (from its root or the subpath of a default
// submodule, as `lw` finds it), and the app boots the module providers and the project provider
// on test config.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createApp, parseProjectConfig, projectSections, type Provider, readManifest } from '@launchwrighthq/kernel';
import { expect, it } from 'vitest';
import config from '../../../../launchwright.config.ts';
import routes from '../../src/routes.mts';

/** The project providers: the default export of each `apps/api/src/providers/*.provider.mts`. */
const projectProviders = Object.values(import.meta.glob<{ default: Provider }>('../../src/providers/*.provider.mts', { eager: true })).map((m) => m.default);
const pkg = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> };

/**
 * The test config of the sections that need a value before the first boot: PGlite in memory, so
 * the test needs no database server, a fixed test secret, the fake secret store, and a boot with
 * no `lw build` of the server-rendered web app.
 */
const TEST_VALUES: Record<string, Record<string, unknown>> = {
  db: { driver: 'pglite' },
  auth: { secret: 'smoke-test-secret-0123456789abcdef' },
  secrets: { default: 'fake' },
  client: { ssr: { missingBundle: 'skip' } },
};

/** True when the nearest `package.json` at or above `from` has a `./server` export. */
function hasServerExport(from: string): boolean {
  let dir = from;
  while (!existsSync(join(dir, 'package.json'))) {
    if (dirname(dir) === dir) return false;
    dir = dirname(dir);
  }
  const exported = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { exports?: Record<string, unknown> }).exports;
  return typeof exported?.['./server'] === 'string';
}

/**
 * The import paths that may export the provider of a module: the root, then its `./server` export,
 * then each default submodule of its `module.toml`. The server export comes before the submodules,
 * because a submodule of a UI library holds files that only a browser build can load.
 */
async function providerPaths(name: string): Promise<string[]> {
  const root = `@launchwrighthq/${name}`;
  const entry = dirname(createRequire(import.meta.url).resolve(root));
  const first = hasServerExport(entry) ? [root, `${root}/server`] : [root];
  let dir = entry;
  while (!existsSync(join(dir, 'module.toml'))) {
    if (dirname(dir) === dir) return first;
    dir = dirname(dir);
  }
  const subs = Object.entries((await readManifest(dir)).submodules).filter(([, sub]) => sub.default === true);
  return [...first, ...subs.map(([sub]) => `${root}/${sub}`)];
}

function isProvider(value: unknown): value is Provider {
  return typeof value === 'object' && value !== null && typeof (value as Provider).name === 'string' && typeof (value as Provider).register === 'function';
}

// The lwVitest() preset gives 60 s per test, enough for the first import of every module source.
it('creates the app from the module providers and the project config', async () => {
  const parsed = parseProjectConfig(config, 'launchwright.config.ts');
  const modules = Object.keys(pkg.dependencies)
    .filter((n) => n.startsWith('@launchwrighthq/') && n !== '@launchwrighthq/kernel' && !n.startsWith('@launchwrighthq/theme-'))
    .map((n) => n.slice('@launchwrighthq/'.length));
  expect(modules.length).toBeGreaterThan(0);
  const providers: Provider[] = [];
  for (const name of modules) {
    expect(Object.keys(parsed.modules), `${name} is in launchwright.config.ts`).toContain(name);
    let found: unknown;
    for (const path of await providerPaths(name)) {
      const ns = (await import(/* @vite-ignore */ path)) as Record<string, unknown>;
      found = Object.values(ns).find((v) => isProvider(v) && v.name === name);
      if (found !== undefined) break;
    }
    expect(found, `@launchwrighthq/${name} exports the provider ${name}`).toBeDefined();
    providers.push(found as Provider);
  }
  const sections = projectSections(parsed, 'local');
  for (const [name, values] of Object.entries(TEST_VALUES)) {
    if (name in sections) sections[name] = { ...(sections[name] as Record<string, unknown>), ...values };
  }
  const app = createApp({ providers: [...providers, ...projectProviders], config: sections });
  await app.boot();
  await app.shutdown();
  expect(routes).toBeDefined();
});

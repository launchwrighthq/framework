// The client-only Vite config of a client example: the plugins of the app's own Vite config
// without the server render, the generated entries and the bundle checks, and the demo entry over
// the app's `index.html`. Vite is an optional peer, so it loads from the app folder at the call and
// the file declares the shapes that it reads.
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveImport } from '@launchwrighthq/kernel';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { DEMO_ENTRY_URL, DEMO_TEMPLATE, demoEntrySource, demoHtml } from './entry.mts';
import { type ClientExampleEntry, exampleClientRoutes, pageFiles } from './routes.mts';

/** The part of a Vite plugin that this file reads. */
export interface DemoPlugin {
  name: string;
  [hook: string]: unknown;
}

/** The part of a Vite config that this file reads and writes. */
export interface DemoViteConfig {
  plugins?: unknown[];
  define?: Record<string, unknown>;
  build?: Record<string, unknown>;
  [key: string]: unknown;
}

interface ViteModule {
  loadConfigFromFile(env: { command: 'build'; mode: string }, file: string, root: string, logLevel: 'silent', logger: undefined, loader: 'runner'): Promise<{ config: DemoViteConfig } | null>;
}

/** The Vite config files of an app, in the order that Vite looks for them. */
export const VITE_CONFIG_FILES = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'];

/**
 * The plugins of the app that a demo build leaves out, by name prefix: the generated entries and the
 * Mini App target (the demo entry replaces them), the bundle checks, the server import paths, the
 * Mini App shell and the service worker, which would cache the example on the docs host.
 */
export const DEMO_SKIPPED_PLUGINS: readonly string[] = [
  'lw-build:client-entries',
  'lw-build:mini-app-target',
  'lw-build:document-budget',
  'lw-build:hidden-sourcemaps',
  'lw:framework-import-paths',
  'launchwright:mini-app-shell',
  'launchwright:precache-service-worker',
];

/** The config keys of the app that the demo build sets itself. */
const OWN_KEYS = ['plugins', 'build', 'environments', 'builder', 'base', 'root', 'cacheDir', 'mode', 'appType', 'configFile'];

/** The package folder of `@launchwrighthq/client`, which resolves the kit stories. */
const CLIENT_PACKAGE = fileURLToPath(new URL('../../../', import.meta.url));

/** The plugins of `option` as a flat list: nested lists and promises resolved, empty entries left out. */
export async function flatPlugins(option: unknown): Promise<DemoPlugin[]> {
  const value: unknown = await option;
  if (Array.isArray(value)) return (await Promise.all(value.map((v: unknown) => flatPlugins(v)))).flat();
  return value === null || value === undefined || value === false ? [] : [value as DemoPlugin];
}

export function keptPlugin(plugin: DemoPlugin): boolean {
  return !DEMO_SKIPPED_PLUGINS.some((prefix) => plugin.name.startsWith(prefix));
}

/** The Vite config file of the app. Throws `client.example.config` when it has none. */
export async function appConfigFile(appDir: string): Promise<string> {
  for (const name of VITE_CONFIG_FILES) {
    const file = join(appDir, name);
    if ((await pathKind(file)) === 'file') return file;
  }
  throw new LaunchwrightError('client.example.config', `The client app ${appDir} has no Vite config: ${VITE_CONFIG_FILES.join(', ')}.`, { context: { app: appDir } });
}

/** The module `specifier` as the folder `dir` resolves it. Throws `code` when it does not. */
async function importFrom<T>(specifier: string, dir: string, code: string): Promise<T> {
  let file: string;
  try {
    file = resolveImport(specifier, dir);
  } catch (cause) {
    throw new LaunchwrightError(code, `${dir} does not resolve ${specifier}. Add it to the dependencies of the app.`, { cause, context: { specifier, dir } });
  }
  return (await import(pathToFileURL(file).href)) as T;
}

/** The config of the app's Vite config file, with its plugins flat and without `DEMO_SKIPPED_PLUGINS`. */
export async function loadAppConfig(appDir: string): Promise<DemoViteConfig> {
  const configFile = await appConfigFile(appDir);
  const vite = await importFrom<ViteModule>('vite', appDir, 'client.example.vite');
  const loaded = await vite.loadConfigFromFile({ command: 'build', mode: 'production' }, configFile, appDir, 'silent', undefined, 'runner');
  if (loaded === null) throw new LaunchwrightError('client.example.config', `The Vite config ${configFile} gave no config.`, { context: { config: configFile } });
  return { ...loaded.config, plugins: (await flatPlugins(loaded.config.plugins)).filter(keptPlugin) };
}

/** The recorded answers of the fixture folder, in file name order. Throws `client.example.fixtures` when the folder is missing. */
export async function readFixtures(dir: string, name: string): Promise<unknown[]> {
  if ((await pathKind(dir)) !== 'dir') {
    throw new LaunchwrightError('client.example.fixtures', `Example ${name} has no fixture folder ${dir}. Run lw example record ${name} first.`, { context: { name, dir } });
  }
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  return Promise.all(files.map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8')) as unknown));
}

/** The first of `specifier` that one of `dirs` resolves. Throws `code` with the folders when none does. */
function resolveFirst(specifier: string, dirs: readonly string[], code: string): string {
  for (const dir of dirs) {
    try {
      return resolveImport(specifier, dir);
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
    }
  }
  throw new LaunchwrightError(code, `None of ${dirs.join(', ')} resolves ${specifier}. Add it to the dependencies of the app.`, { context: { specifier } });
}

/** The plugin of the demo build: the demo entry, and the app document with the entry in it. */
export function clientDemoPlugin(appDir: string, source: () => Promise<string>): DemoPlugin {
  const entry = `\0${DEMO_ENTRY_URL}`;
  const index = resolve(appDir, 'index.html');
  let template = false;
  return {
    name: 'lw-client:demo',
    enforce: 'pre',
    async buildStart() {
      template = (await pathKind(index)) !== 'file';
    },
    resolveId: (id: string) => (id === DEMO_ENTRY_URL ? entry : template && resolve(appDir, id) === index ? index : undefined),
    load: (id: string) => (id === entry ? source() : template && id === index ? DEMO_TEMPLATE : undefined),
    transformIndexHtml: { order: 'pre', handler: demoHtml },
  };
}

export interface DemoConfigContext {
  root: string;
  entry: ClientExampleEntry;
  /** The absolute fixture folder. */
  fixturesDir: string;
  base: string;
}

/** The demo entry source of `ctx`, with the routes, the pages and the fixtures read now. */
async function entrySource(ctx: DemoConfigContext, appDir: string): Promise<string> {
  const rootFile = join(appDir, 'src', 'root.tsx');
  return demoEntrySource({
    kit: ctx.entry.kit,
    pages: await pageFiles(appDir),
    rootFile: (await pathKind(rootFile)) === 'file' ? rootFile : null,
    routes: await exampleClientRoutes(ctx.root, ctx.entry),
    fixtures: await readFixtures(ctx.fixturesDir, ctx.entry.name),
    apiPattern: ctx.entry.apiPattern,
    platforms: ctx.entry.platforms,
    stories: resolveImport(`@launchwrighthq/ui/${ctx.entry.kit}/stories`, CLIENT_PACKAGE),
    css: [resolveFirst('@launchwrighthq/theme-default/theme.css', [appDir, ctx.root], 'client.example.theme')],
  });
}

/** The client-only Vite config of the demo build of `ctx.entry`. `lw example build` sets the base and the output folder over it. */
export async function demoViteConfig(ctx: DemoConfigContext): Promise<DemoViteConfig> {
  const appDir = resolve(ctx.root, ctx.entry.app);
  const app = await loadAppConfig(appDir);
  const rest: DemoViteConfig = { ...app };
  for (const key of OWN_KEYS) delete rest[key];
  const source = await entrySource(ctx, appDir);
  return {
    ...rest,
    configFile: false,
    root: appDir,
    appType: 'spa',
    mode: 'production',
    cacheDir: join(ctx.root, 'node_modules', '.vite', `example-${ctx.entry.name}`),
    // The root of `@launchwrighthq/client` reads the Node `global` at load, as in the Lab frames.
    define: { global: 'globalThis', ...rest.define },
    plugins: [clientDemoPlugin(appDir, () => Promise.resolve(source)), ...(app.plugins ?? [])],
    build: { rolldownOptions: { input: join(appDir, 'index.html') } },
  };
}


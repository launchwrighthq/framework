// The generated entries of a web app. The plugin gives four virtual modules: the page map of
// `<pagesDir>/**/*.page.tsx`, the client entry, the server entry and the page routes. The client
// entry goes into `index.html` at `<!--ssr-scripts-->`, so a build takes it as an input. An app
// with no `index.html` gets `DOCUMENT_TEMPLATE`.
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { CLIENT_ENTRY_URL, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Plugin, ResolvedConfig, ViteDevServer } from 'vite';
import type { UiLibrary } from './ui-library.mts';

export const PAGES_MODULE = 'virtual:lw-client-pages';
export const CLIENT_ENTRY_MODULE = 'virtual:lw-client-entry';
export const SERVER_ENTRY_MODULE = 'virtual:lw-server-entry';
export const ROUTES_MODULE = 'virtual:lw-routes';
/** The URL of the client entry in `index.html`. A URL, not a virtual id, so the HTML build resolves it. */
export { CLIENT_ENTRY_URL };
export const CLIENT_ENTRIES_PLUGIN = 'lw-build:client-entries';
/** The name of the plugin that marks a Mini App target (`miniAppTarget`). */
export const MINI_APP_TARGET = 'lw-build:mini-app-target';
export const PAGE_SUFFIX = '.page.tsx';

/** The document of an app with no `index.html`. The renderer fills the three markers. */
export const DOCUMENT_TEMPLATE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <!--ssr-head-->
  </head>
  <body>
    <!--ssr-body-->
    <!--ssr-scripts-->
  </body>
</html>
`;

export interface ClientEntriesOptions {
  ui: UiLibrary;
  /** Build the Telegram Mini App entry. Default: true when the config has a `miniAppTarget`. */
  mini?: boolean;
  /** The page folder, relative to the app folder. Default `src/pages`. */
  pagesDir?: string;
  /** The module around every page, relative to the app folder. Default `src/root.tsx`; it may be absent. */
  rootFile?: string;
  /** An own client entry, relative to the app folder. It replaces the generated one. */
  entry?: string;
  /** An own server entry, relative to the app folder. It replaces the generated one. */
  serverEntry?: string;
}

/** What `api` of the plugin gives: the page files by page name, as Vite manifest keys. */
export interface ClientEntriesApi {
  pageFiles(): Promise<Record<string, string>>;
}

const posix = (path: string): string => (sep === '/' ? path : path.split(sep).join('/'));
const json = (value: unknown): string => JSON.stringify(value);

/** The page files under `dir`, as absolute paths with `/` separators, sorted. `node_modules` is skipped. A missing folder gives none. */
export async function findPageFiles(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir, { recursive: true });
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('build.pages.dir', `The page folder ${dir} cannot be read.`, { cause, context: { dir } });
  }
  return names
    .filter((name) => name.endsWith(PAGE_SUFFIX) && !posix(name).split('/').includes('node_modules'))
    .map((name) => posix(resolve(dir, name)))
    .sort();
}

/** The page name of `file`: its path below `pagesDir` with no suffix, such as `auth/sign-in`. */
export function pageName(pagesDir: string, file: string): string {
  return posix(relative(pagesDir, file)).slice(0, -PAGE_SUFFIX.length);
}

/** The page files by page name, relative to `root`: the keys of the Vite manifest. */
export function pageFilesOf(root: string, pagesDir: string, files: readonly string[]): Record<string, string> {
  return Object.fromEntries(files.map((file) => [pageName(pagesDir, file), posix(relative(root, file))]));
}

/** The code of `virtual:lw-client-pages`: one lazy import per page, and the page files. */
export function pagesModuleCode(pageFiles: Readonly<Record<string, string>>): string {
  const pages = Object.entries(pageFiles).map(([name, file]) => `  ${json(name)}: () => import(${json(`/${file}`)}),`);
  return ['export const pages = {', ...pages, '};', `export const pageFiles = ${json(pageFiles)};`, ''].join('\n');
}

/** The import of the root module and the expression that passes it, or none when the app has no root file. */
function rootParts(rootFile: string | null): { imports: string[]; spread: string } {
  if (rootFile === null) return { imports: [], spread: '' };
  return { imports: [`import * as root from ${json(`/${rootFile}`)};`], spread: ', root' };
}

/**
 * The code of `virtual:lw-client-entry`. `rootFile` is relative to the app folder, or null. No
 * top-level await: a page chunk imports the entry chunk for the shared code, so an entry that
 * waits for the page module never finishes. A failed start reaches the console as an unhandled
 * rejection.
 */
export function clientEntryCode(ui: UiLibrary, rootFile: string | null, { mini }: { mini: boolean }): string {
  const root = rootParts(rootFile);
  return [
    `import { startClient } from ${json(`@launchwrighthq/client/${ui}`)};`,
    `import { pages, pageFiles } from ${json(PAGES_MODULE)};`,
    ...root.imports,
    `void startClient({ pages, pageFiles${root.spread}, mini: ${mini} });`,
    '',
  ].join('\n');
}

/** The code of `virtual:lw-server-entry`: the UI library, the pages and `createRenderer`. */
export function serverEntryCode(ui: UiLibrary, rootFile: string | null): string {
  const root = rootParts(rootFile);
  const factory = ui === 'solid' ? 'createSolidServerEntry' : 'createReactServerEntry';
  return [
    `import { ${factory} } from ${json(`@launchwrighthq/client/${ui}/server`)};`,
    `import { pages, pageFiles } from ${json(PAGES_MODULE)};`,
    ...root.imports,
    `export const library = ${json(ui)};`,
    'export { pages };',
    `export function createRenderer(opts) { return ${factory}({ ...opts, pages, pageFiles${root.spread} }); }`,
    '',
  ].join('\n');
}

/** The code of `virtual:lw-routes`: the page routes from the payload in the browser, none on the server. */
export function routesModuleCode(): string {
  return [`import { readPayload } from "@launchwrighthq/client";`, `export const routes = typeof document === 'undefined' ? [] : readPayload().routes;`, ''].join('\n');
}

/** `html` with the client entry script after `<!--ssr-scripts-->`, else before `</body>`. Unchanged when it has the script. */
export function injectEntryScript(html: string): string {
  if (html.includes(CLIENT_ENTRY_URL)) return html;
  const tag = `<script type="module" src="${CLIENT_ENTRY_URL}"></script>`;
  if (html.includes('<!--ssr-scripts-->')) return html.replace('<!--ssr-scripts-->', `<!--ssr-scripts-->${tag}`);
  if (html.includes('</body>')) return html.replace('</body>', `${tag}</body>`);
  return `${html}${tag}`;
}

/** Marks a config as the Mini App target, so `clientEntries` builds the Mini App entry. */
export function miniAppTarget(mount: string): Plugin {
  return { name: MINI_APP_TARGET, api: { mount } };
}

/** The file `file` relative to `root` when it exists, else null. */
function ownFile(root: string, file: string): string | null {
  return existsSync(resolve(root, file)) ? posix(file) : null;
}

/** The resolved id of each module of the plugin. */
const RESOLVED: Readonly<Record<string, string>> = {
  [PAGES_MODULE]: `\0${PAGES_MODULE}`,
  [CLIENT_ENTRY_MODULE]: `\0${CLIENT_ENTRY_MODULE}`,
  [CLIENT_ENTRY_URL]: `\0${CLIENT_ENTRY_MODULE}`,
  [SERVER_ENTRY_MODULE]: `\0${SERVER_ENTRY_MODULE}`,
  [ROUTES_MODULE]: `\0${ROUTES_MODULE}`,
};

/** Invalidates the page map in each environment when a page file is added or removed, and reloads the browser. */
function reloadOnPageChange(server: ViteDevServer): void {
  const reload = (file: string): void => {
    if (!file.endsWith(PAGE_SUFFIX)) return;
    for (const env of Object.values(server.environments)) {
      const mod = env.moduleGraph.getModuleById(`\0${PAGES_MODULE}`);
      if (mod !== undefined) env.moduleGraph.invalidateModule(mod);
    }
    server.ws.send({ type: 'full-reload' });
  };
  server.watcher.on('add', reload);
  server.watcher.on('unlink', reload);
}

/**
 * The plugin of the generated entries. When a config holds two, the first one wins and the
 * second one does nothing, so a preset and an app config can both add it.
 */
export function clientEntries(opts: ClientEntriesOptions): Plugin<ClientEntriesApi> {
  let config: ResolvedConfig | null = null;
  let active = true;
  let mini = opts.mini ?? false;
  const resolved = (): ResolvedConfig => {
    if (config === null) throw new LaunchwrightError('build.entries.config', 'clientEntries loaded a module before Vite resolved the config.');
    return config;
  };
  const pagesDir = (): string => resolve(resolved().root, opts.pagesDir ?? 'src/pages');
  const pageFiles = async (): Promise<Record<string, string>> => pageFilesOf(resolved().root, pagesDir(), await findPageFiles(pagesDir()));
  const rootFile = (): string | null => ownFile(resolved().root, opts.rootFile ?? 'src/root.tsx');
  const indexPath = (): string => posix(resolve(resolved().root, 'index.html'));
  const plugin: Plugin<ClientEntriesApi> = {
    name: CLIENT_ENTRIES_PLUGIN,
    enforce: 'pre',
    api: { pageFiles },
    configResolved(resolvedConfig) {
      config = resolvedConfig;
      active = resolvedConfig.plugins.find((p) => p.name === CLIENT_ENTRIES_PLUGIN) === plugin;
      mini = opts.mini ?? resolvedConfig.plugins.some((p) => p.name === MINI_APP_TARGET);
    },
    resolveId(id) {
      if (!active) return null;
      if (Object.hasOwn(RESOLVED, id)) return RESOLVED[id];
      if (posix(id) === indexPath() && !existsSync(id)) return indexPath();
      return null;
    },
    async load(id) {
      if (!active) return null;
      if (id === indexPath() && !existsSync(id)) return DOCUMENT_TEMPLATE;
      if (id === RESOLVED[PAGES_MODULE]) return pagesModuleCode(await pageFiles());
      if (id === RESOLVED[ROUTES_MODULE]) return routesModuleCode();
      if (id === RESOLVED[CLIENT_ENTRY_MODULE]) {
        return opts.entry === undefined ? clientEntryCode(opts.ui, rootFile(), { mini }) : `import ${json(`/${posix(opts.entry)}`)};\n`;
      }
      if (id === RESOLVED[SERVER_ENTRY_MODULE]) {
        return opts.serverEntry === undefined ? serverEntryCode(opts.ui, rootFile()) : `export * from ${json(`/${posix(opts.serverEntry)}`)};\n`;
      }
      return null;
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => (active ? injectEntryScript(html) : html),
    },
    configureServer(server) {
      if (active) reloadOnPageChange(server);
    },
  };
  return plugin;
}

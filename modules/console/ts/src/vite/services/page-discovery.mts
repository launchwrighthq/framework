// The page discovery plugin. It gives the virtual module
// `virtual:lw-console-pages`, which reads the facts of each `*.page.tsx` file under the page folder
// of the web app and exports `pages`. The component of a page loads with its route. A dev server
// reloads when a page file is added or removed. In a build, the plugin also leaves out the pages of
// the modules that the project does not enable.
import { readdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { Plugin, ViteDevServer } from 'vite';
import { definedKind, foldersOf, inFolders, KINDS_FILE, OPERATOR, readKindFolders } from './kinds.mts';
import { FACTS_QUERY, isFactsId, pageFactsCode } from './page-facts.mts';
import { disabledPages, projectModules } from './page-modules.mts';

/** The id that an app imports: `import { pages } from 'virtual:lw-console-pages'`. */
export const PAGES_MODULE = 'virtual:lw-console-pages';
const RESOLVED = `\0${PAGES_MODULE}`;

export interface PageDiscoveryOptions {
  /** The page folder, relative to the Vite root (the web app folder). Default `src`. */
  dir?: string;
  /** The file suffix of a page. Default `.page.tsx`. */
  suffix?: string;
  /** The module that gives `discoveredPages` and `lazyPage`. Default `@launchwrighthq/console/react`. */
  runtime?: string;
  /** The allow list of the console kinds, relative to the Vite root. Default `console-kinds.json`. A kind bundle reads it. */
  kinds?: string;
  /** The enabled modules. A build leaves out the pages of any other module. Default: the modules of `launchwright.config.ts`; `false` keeps every page. */
  modules?: readonly string[] | false;
}

const posix = (path: string): string => (sep === '/' ? path : path.split(sep).join('/'));

/** The page files under `dir`, as absolute paths with `/` separators, sorted. `node_modules` is skipped. */
export async function findPageFiles(dir: string, suffix: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir, { recursive: true });
  } catch (err) {
    throw new LaunchwrightError('console.pages.dir', `The console page folder ${dir} cannot be read.`, { cause: err, context: { dir } });
  }
  return names
    .filter((name) => name.endsWith(suffix) && !posix(name).split('/').includes('node_modules'))
    .map((name) => posix(resolve(dir, name)))
    .sort();
}

/** The code of the virtual module: per page file its facts and an import of the file by route, and `pages` from `discoveredPages`. */
export function pagesModuleCode(root: string, files: readonly string[], runtime: string): string {
  const imports = files.map((file, i) => `import { meta as meta${i} } from ${JSON.stringify(`${file}${FACTS_QUERY}`)};`);
  const list = files.map((file, i) => `  [${JSON.stringify(posix(relative(root, file)))}, lazyPage(meta${i}, () => import(${JSON.stringify(file)}))],`);
  return [`import { discoveredPages, lazyPage } from ${JSON.stringify(runtime)};`, ...imports, 'export const pageFiles = [', ...list, '];', 'export const pages = discoveredPages(pageFiles);', ''].join('\n');
}

/** The enabled modules of a build: the option, else the project config. Null keeps every page. */
async function buildModules(option: PageDiscoveryOptions['modules'], root: string): Promise<ReadonlySet<string> | null> {
  if (option === false) return null;
  return option === undefined ? projectModules(root) : new Set(['console', ...option]);
}

function reloadOnChange(server: ViteDevServer, suffix: string): void {
  const reload = (file: string): void => {
    if (!file.endsWith(suffix)) return;
    const mod = server.moduleGraph.getModuleById(RESOLVED);
    if (mod !== undefined) server.moduleGraph.invalidateModule(mod);
    server.ws.send({ type: 'full-reload' });
  };
  server.watcher.on('add', reload);
  server.watcher.on('unlink', reload);
}

/**
 * The Vite plugin. Add it to the console app config, then import `pages` from `virtual:lw-console-pages`.
 * In a kind bundle (`consoleKind()`), it takes only the page files in the folders of the kind.
 */
export function pageDiscovery(opts: PageDiscoveryOptions = {}): Plugin {
  const suffix = opts.suffix ?? '.page.tsx';
  const runtime = opts.runtime ?? '@launchwrighthq/console/react';
  let root: string | null = null;
  let only: readonly string[] | null = null;
  let building = false;
  let enabled: Promise<ReadonlySet<string> | null> | null = null;
  return {
    name: 'lw-console-page-discovery',
    configResolved(config) {
      root = config.root;
      building = config.command === 'build';
      const kind = definedKind(config.define);
      only = kind === undefined || kind === OPERATOR ? null : foldersOf(readKindFolders(config.root, opts.kinds ?? KINDS_FILE), kind);
    },
    resolveId(id) {
      return id === PAGES_MODULE ? RESOLVED : null;
    },
    async load(id) {
      if (id !== RESOLVED) return null;
      if (root === null) throw new LaunchwrightError('console.pages.root', 'pageDiscovery loaded its module before Vite resolved the config.');
      const app = root;
      const files = (await findPageFiles(resolve(app, opts.dir ?? 'src'), suffix)).filter((file) => only === null || inFolders(file, app, only));
      return pagesModuleCode(app, files, runtime);
    },
    async transform(code, id) {
      if (isFactsId(id)) return { code: pageFactsCode(code, id.slice(0, -FACTS_QUERY.length)), map: null };
      if (!building || root === null || !code.includes('modulePage(')) return null;
      enabled ??= buildModules(opts.modules, root);
      const modules = await enabled;
      const next = modules === null ? null : disabledPages(code, id, modules);
      return next === null ? null : { code: next, map: null };
    },
    configureServer(server) {
      reloadOnChange(server, suffix);
    },
  };
}

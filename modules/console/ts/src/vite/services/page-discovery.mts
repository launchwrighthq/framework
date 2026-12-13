// The page discovery plugin. It gives the virtual module
// `virtual:lw-console-pages`, which imports each `*.page.tsx` file under the page folder of the
// web app and exports `pages`. A dev server reloads when a page file is added or removed.
import { readdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { Plugin, ViteDevServer } from 'vite';
import { definedKind, foldersOf, inFolders, KINDS_FILE, OPERATOR, readKindFolders } from './kinds.mts';

/** The id that an app imports: `import { pages } from 'virtual:lw-console-pages'`. */
export const PAGES_MODULE = 'virtual:lw-console-pages';
const RESOLVED = `\0${PAGES_MODULE}`;

export interface PageDiscoveryOptions {
  /** The page folder, relative to the Vite root (the web app folder). Default `src`. */
  dir?: string;
  /** The file suffix of a page. Default `.page.tsx`. */
  suffix?: string;
  /** The module that gives `discoveredPages`. Default `@launchwrighthq/console/react`. */
  runtime?: string;
  /** The allow list of the console kinds, relative to the Vite root. Default `console-kinds.json`. A kind bundle reads it. */
  kinds?: string;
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

/** The code of the virtual module: one import per page file and `pages` from `discoveredPages`. */
export function pagesModuleCode(root: string, files: readonly string[], runtime: string): string {
  const imports = files.map((file, i) => `import * as page${i} from ${JSON.stringify(file)};`);
  const list = files.map((file, i) => `  [${JSON.stringify(posix(relative(root, file)))}, page${i}],`);
  return [`import { discoveredPages } from ${JSON.stringify(runtime)};`, ...imports, 'export const pageFiles = [', ...list, '];', 'export const pages = discoveredPages(pageFiles);', ''].join('\n');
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
  return {
    name: 'lw-console-page-discovery',
    configResolved(config) {
      root = config.root;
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
    configureServer(server) {
      reloadOnChange(server, suffix);
    },
  };
}

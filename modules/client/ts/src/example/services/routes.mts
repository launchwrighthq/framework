// The page routes of a client app for its example: the page routes of the route tables of the
// project (`apps/<app>/src/routes.mts`) whose page the client app holds, and one route per other
// page file by its name. The recorder visits them, and the demo build matches them in the browser.
import { readdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { importSource, pathKind } from '@launchwrighthq/kernel/fs';
import { UI_ELEMENTS_PATH } from '../../demo/services/ui-elements.mts';
import type { ClientRoute } from '../../services/document.mts';

/** What the client adapter reads of an entry of config `build.examples`. */
export interface ClientExampleEntry {
  name: string;
  /** The app folder, relative to the project root. */
  app: string;
  kit: 'react' | 'solid';
  /** The URL base path of the build. */
  base: string;
  /** The regex source of the API paths. */
  apiPattern: string;
  /** The path that the recorder opens first to sign in. */
  signIn?: string | undefined;
  platforms?: readonly string[] | undefined;
}

export const PAGE_SUFFIX = '.page.tsx';
/** The page folder of a client app, relative to the app folder. */
export const PAGES_DIR = 'src/pages';
/** The route table of a node app, relative to the app folder. */
export const APP_ROUTES = 'src/routes.mts';

/** The pages of a sign-in flow that need a code from a mail or a pending session: the recorder skips them. */
export const AUTH_FLOW_PAGE = /(^|\/)(sign-in|two-factor)$/;

/** One page route of a route table, as `http` records it. */
interface PageEntry {
  kind: string;
  path: string;
  page?: string;
  locales: 'prefix' | 'none';
}

/** The page files of the app by page name, as absolute paths, sorted by name. */
export async function pageFiles(appDir: string): Promise<Record<string, string>> {
  const dir = join(appDir, PAGES_DIR);
  if ((await pathKind(dir)) !== 'dir') return {};
  const names = (await readdir(dir, { recursive: true })).filter((name) => name.endsWith(PAGE_SUFFIX) && !name.split(sep).includes('node_modules'));
  const pairs = names.map((name): [string, string] => [name.split(sep).join('/').slice(0, -PAGE_SUFFIX.length), resolve(dir, name)]);
  return Object.fromEntries(pairs.sort(([a], [b]) => a.localeCompare(b)));
}

function isPageEntry(value: unknown): value is PageEntry {
  const v = value as Partial<PageEntry> | null;
  return v !== null && typeof v === 'object' && v.kind === 'page' && typeof v.path === 'string' && typeof v.page === 'string';
}

/** The page entries of every route table that a module exports: an object with a `routes` list. */
function pageEntriesOf(mod: Record<string, unknown>): PageEntry[] {
  return Object.values(mod).flatMap((value) => {
    const routes = (value as { routes?: unknown } | null)?.routes;
    return Array.isArray(routes) ? routes.filter(isPageEntry) : [];
  });
}

/** The route table files of the apps of `<root>/apps`, other than the client app. */
async function routeTableFiles(root: string, appDir: string): Promise<string[]> {
  const apps = join(root, 'apps');
  if ((await pathKind(apps)) !== 'dir') return [];
  const out: string[] = [];
  for (const name of (await readdir(apps)).sort()) {
    const file = join(apps, name, APP_ROUTES);
    if (resolve(apps, name) !== resolve(appDir) && (await pathKind(file)) === 'file') out.push(file);
  }
  return out;
}

/** The page entries of the route tables of the project. Throws `client.example.routes` when a table does not load. */
export async function projectPageEntries(root: string, appDir: string): Promise<PageEntry[]> {
  const out: PageEntry[] = [];
  for (const file of await routeTableFiles(root, appDir)) out.push(...pageEntriesOf(await importSource(file, root, { code: 'client.example.routes', what: 'route table' })));
  return out;
}

/** The route of a page by its name alone: `home` and `index` at `/`, any other page at `/<name>`. */
export function nameRoute(page: string): ClientRoute {
  const path = page === 'home' || page === 'index' ? '/' : `/${page}`;
  return { path, page, locales: 'none' };
}

/**
 * The routes of `entries` whose page `pages` holds, once per path, then the route by its name of
 * each page that no entry routes.
 */
export function clientRoutesOf(entries: readonly PageEntry[], pages: readonly string[]): ClientRoute[] {
  const known = new Set(pages);
  const seen = new Set<string>();
  const routed = new Set<string>();
  const out: ClientRoute[] = [];
  for (const e of entries) {
    const key = `${e.locales} ${e.path}`;
    if (e.page === undefined || !known.has(e.page) || seen.has(key)) continue;
    seen.add(key);
    routed.add(e.page);
    out.push({ path: e.path, page: e.page, locales: e.locales });
  }
  const paths = new Set(out.map((r) => r.path));
  return [...out, ...pages.filter((p) => !routed.has(p)).map(nameRoute).filter((r) => !paths.has(r.path))];
}

/** The page routes of the client app of `entry`. Throws `client.example.pages` when the app has no page file. */
export async function exampleClientRoutes(root: string, entry: ClientExampleEntry): Promise<ClientRoute[]> {
  const appDir = resolve(root, entry.app);
  const pages = Object.keys(await pageFiles(appDir));
  if (pages.length === 0) {
    const dir = relative(root, join(appDir, PAGES_DIR));
    throw new LaunchwrightError('client.example.pages', `Example ${entry.name}: the client app has no page file *${PAGE_SUFFIX} in ${dir}.`, { context: { name: entry.name, dir } });
  }
  return clientRoutesOf(await projectPageEntries(root, appDir), pages);
}

/**
 * The paths that the recorder visits: each route with no parameter, other than the sign-in flow
 * and the sign-in path of the entry, then the UI elements page.
 */
export function recorderPaths(routes: readonly ClientRoute[], entry: Pick<ClientExampleEntry, 'signIn'>): string[] {
  const paths = routes.filter((r) => !/[:*]/.test(r.path) && !AUTH_FLOW_PAGE.test(r.page) && r.path !== entry.signIn).map((r) => r.path);
  return [...new Set([...paths, UI_ELEMENTS_PATH])];
}

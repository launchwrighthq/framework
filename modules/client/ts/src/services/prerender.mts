// Static export: renders each public page route in each locale to a file, and
// writes `_redirects` and `_headers` from the route groups. The `edge` capability `staticSite`
// uploads the folder (`lw deploy static`).
import type { RouteEntry, RouteTable } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { REDIRECT_STATUSES } from '@launchwrighthq/kernel/fetch';

/** One rule of `_redirects`: `from to status`. A `:name` placeholder or a `*` splat may appear in both. */
export interface PrerenderRedirect {
  from: string;
  to: string;
  status: number;
}

export interface PrerenderOptions {
  /** The route tables of the app, the same that go to `buildHonoApp`. */
  routes: RouteTable | readonly RouteTable[];
  /** The supported locales. The first one is the default locale. */
  locales: readonly string[];
  /** The output folder. Files in it are replaced; other files stay. */
  out: string;
  /** Answers one request: the `fetch` of the Hono app of `buildHonoApp` with a bound `PAGE_RENDERER`. */
  fetch: (req: Request) => Response | Promise<Response>;
  /** The origin of the requests. Default `http://prerender.localhost`. */
  origin?: string;
  /** The path segment of a locale. Default: the locale in lower case, as the `http` resolver. */
  segment?: (locale: string) => string;
  /**
   * The values of the path parameters of a route, by route id or route path. A route with a
   * parameter and no entry is not rendered and is listed in `skipped`.
   */
  params?: Readonly<Record<string, ReadonlyArray<Readonly<Record<string, string>>>>>;
  /**
   * `file` writes `/en/pricing` as `en/pricing.html` (Cloudflare Pages serves it at `/en/pricing`).
   * `folder` writes `en/pricing/index.html`, for a host that serves the index of a folder (Bunny).
   * Default `file`.
   */
  layout?: 'file' | 'folder';
  /** Headers for every path, written as the `/*` block of `_headers`, for example a CSP. */
  headers?: Readonly<Record<string, string>>;
}

export interface PrerenderResult {
  /** The written page files, relative to `out`, in write order. */
  files: string[];
  redirects: PrerenderRedirect[];
  /** Public page routes that were not rendered, with the reason. */
  skipped: Array<{ path: string; reason: string }>;
}

function tables(routes: RouteTable | readonly RouteTable[]): readonly RouteTable[] {
  return 'routes' in routes ? [routes as RouteTable] : (routes as readonly RouteTable[]);
}

/** A page route that any visitor can open: GET, no `auth`, no `permission`. */
export function isPublicPage(route: RouteEntry): boolean {
  return route.kind === 'page' && route.method === 'GET' && (route.auth === undefined || route.auth.length === 0) && route.permission === undefined;
}

/** The URL path of a route path in a locale segment: `/` in `en` gives `/en`. */
function localized(segment: string, path: string): string {
  return path === '/' ? `/${segment}` : `/${segment}${path}`;
}

/** A redirect target names the matched rest of a `*` path as `:splat`: `/en/docs/*` gives `/en/docs/:splat`. */
function splatTarget(path: string): string {
  return path.replace(/\*$/, ':splat');
}

/** Fills the `:name` parameters of a path. Throws `client.prerender.params` for a missing value. */
function fill(path: string, values: Readonly<Record<string, string>>): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, (_m, name: string) => {
    const value = values[name];
    if (value === undefined || value === '') {
      throw new LaunchwrightError('client.prerender.params', `The prerender params of ${path} have no value for "${name}"`, { context: { path, name } });
    }
    return encodeURIComponent(value);
  });
}

/** The file of a URL path, relative to the output folder. */
export function fileOf(urlPath: string, layout: 'file' | 'folder' = 'file'): string {
  const clean = urlPath.replace(/\/+$/, '');
  if (clean === '') return 'index.html';
  const rel = clean.slice(1).split('/').map((s) => decodeURIComponent(s)).join('/');
  if (rel.split('/').some((s) => s === '' || s === '.' || s === '..' || s.includes('\\'))) {
    throw new LaunchwrightError('client.prerender.path', `The path ${urlPath} has no safe file name`, { context: { path: urlPath } });
  }
  return layout === 'folder' ? `${rel}/index.html` : `${rel}.html`;
}

/** The text of `_redirects`: one `from to status` line per rule. */
export function redirectsText(rules: readonly PrerenderRedirect[]): string {
  return rules.map((r) => `${r.from} ${r.to} ${r.status}\n`).join('');
}

/** The text of `_headers`: a path line, then one indented `Name: value` line per header. */
export function headersText(blocks: ReadonlyArray<{ path: string; headers: Readonly<Record<string, string>> }>): string {
  return blocks
    .filter((b) => Object.keys(b.headers).length > 0)
    .map((b) => `${b.path}\n${Object.entries(b.headers).map(([k, v]) => `  ${k}: ${v}\n`).join('')}`)
    .join('');
}

/**
 * Renders each public page route in each locale to a file of `out`, through `fetch`.
 *
 * - A route of a `locales: 'prefix'` group gives one file per locale (`/en/pricing`, `/pt-br/pricing`).
 *   Any other route gives one file, rendered with `Accept-Language` of the default locale.
 * - `_redirects` sends the path without a locale segment to the default locale (302), and `/` to
 *   the default locale when no route answers `/`. A loader `redirect()` becomes a rule too.
 * - `_headers` holds `headers` for `/*` and the `cache` of each route group for its paths.
 *
 * A status other than 200 or a redirect throws `client.prerender.status`.
 */
export async function prerender(opts: PrerenderOptions): Promise<PrerenderResult> {
  if (opts.locales.length === 0) throw new LaunchwrightError('client.prerender.locales', 'prerender needs at least one locale');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { dirname, join } = await import('node:path');
  const origin = (opts.origin ?? 'http://prerender.localhost').replace(/\/+$/, '');
  const segment = opts.segment ?? ((l: string) => l.toLowerCase());
  const [defaultLocale] = opts.locales as [string, ...string[]];
  const layout = opts.layout ?? 'file';
  const result: PrerenderResult = { files: [], redirects: [], skipped: [] };
  const headerBlocks: Array<{ path: string; headers: Record<string, string> }> = [];
  if (opts.headers !== undefined) headerBlocks.push({ path: '/*', headers: { ...opts.headers } });

  const all = tables(opts.routes).flatMap((t) => t.routes);
  const pages = all.filter(isPublicPage);
  const prefixed = pages.filter((r) => r.locales === 'prefix');
  const rootTaken = all.some((r) => r.method === 'GET' && r.locales !== 'prefix' && r.path === '/');
  const seenRedirect = new Set<string>();
  const addRedirect = (rule: PrerenderRedirect): void => {
    if (seenRedirect.has(rule.from)) return;
    seenRedirect.add(rule.from);
    result.redirects.push(rule);
  };

  if (prefixed.length > 0 && !rootTaken) addRedirect({ from: '/', to: `/${segment(defaultLocale)}`, status: 302 });
  for (const r of prefixed) {
    if (r.path !== '/') addRedirect({ from: r.path, to: splatTarget(localized(segment(defaultLocale), r.path)), status: 302 });
  }

  for (const route of pages) {
    const hasParams = /[:*]/.test(route.path);
    const values = hasParams ? (opts.params?.[route.id ?? ''] ?? opts.params?.[route.path]) : [{}];
    if (values === undefined) {
      result.skipped.push({ path: route.path, reason: 'the path has parameters and params names no values for it' });
      continue;
    }
    if (route.path.includes('*')) {
      result.skipped.push({ path: route.path, reason: 'a path with * has no file' });
      continue;
    }
    const locales = route.locales === 'prefix' ? opts.locales : [defaultLocale];
    for (const v of values) {
      const path = fill(route.path, v);
      for (const locale of locales) {
        const urlPath = route.locales === 'prefix' ? localized(segment(locale), path) : path;
        const res = await opts.fetch(new Request(`${origin}${urlPath}`, { headers: { accept: 'text/html', 'accept-language': locale }, redirect: 'manual' }));
        if (REDIRECT_STATUSES.has(res.status)) {
          const location = res.headers.get('location') ?? '/';
          const target = new URL(location, `${origin}${urlPath}`);
          addRedirect({ from: urlPath, to: target.origin === origin ? `${target.pathname}${target.search}` : target.toString(), status: res.status });
          continue;
        }
        if (res.status !== 200) {
          throw new LaunchwrightError('client.prerender.status', `GET ${urlPath} answered ${res.status}; a prerendered page must answer 200 or a redirect`, {
            context: { path: urlPath, status: res.status },
          });
        }
        const file = fileOf(urlPath, layout);
        const target = join(opts.out, ...file.split('/'));
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, new Uint8Array(await res.arrayBuffer()));
        result.files.push(file);
        if (route.cache !== undefined) headerBlocks.push({ path: urlPath, headers: { 'Cache-Control': route.cache } });
      }
    }
  }

  await mkdir(opts.out, { recursive: true });
  await writeFile(join(opts.out, '_redirects'), redirectsText(result.redirects));
  await writeFile(join(opts.out, '_headers'), headersText(headerBlocks));
  return result;
}

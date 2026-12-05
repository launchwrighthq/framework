// The URLs that the parity check visits: one per page route, the `examples` of a page for a route
// with parameters. A route with parameters and no examples is `skipped`, and a page that renders
// in the browser only is `client-rendered`.

/** One page route of the node app, as `pageRoutesOf` of the http module gives it. */
export interface PageRoute {
  path: string;
  page: string;
  /** The web app of the enclosing group. */
  app?: string;
  /** The `ssr` of the narrowest group. */
  ssr?: boolean;
  /** `prefix`: the path starts with a locale segment. */
  locales?: 'prefix' | 'none';
}

/** The parity facts of one page file: its `ssr` and `examples` exports. */
export interface PageFacts {
  ssr?: boolean;
  examples?: readonly string[];
}

export type TargetStatus = 'visit' | 'skipped' | 'client-rendered';

/** One page route of the check. `urls` is empty unless the status is `visit`. */
export interface ParityTarget {
  page: string;
  route: string;
  status: TargetStatus;
  urls: string[];
}

/** True when `path` has a `:name` or `*` segment. */
export function hasParams(path: string): boolean {
  return path.split('/').some((s) => s.startsWith(':') || s.includes('*'));
}

/** The page routes of web app `app`: its own groups, and the groups that name no app when it is the default app. */
export function routesOfApp(routes: readonly PageRoute[], app: string, { isDefault }: { isDefault: boolean }): PageRoute[] {
  return routes.filter((r) => r.app === app || (r.app === undefined && isDefault));
}

/** `path` below `base`: `/tg/` and `/items/1` give `/tg/items/1`. */
export function underBase(base: string, path: string): string {
  if (base === '/' || base === '') return path;
  return `${base.replace(/\/$/, '')}${path === '/' ? '/' : path}`;
}

export interface TargetOptions {
  /** The `ssr.enabled` of the app, or of its Mini App. */
  appSsr: boolean;
  /** `/`, or the Mini App mount. Default `/`. */
  base?: string;
  /** The segment of the default locale, put before the path of a `prefix` route. A Mini App path has none. */
  localeSegment?: string;
}

/** `path` with the locale segment in front, for a route with locale prefix. */
function withLocale(route: PageRoute, path: string, segment: string | undefined): string {
  if (route.locales !== 'prefix' || segment === undefined) return path;
  return `/${segment}${path === '/' ? '' : path}`;
}

/**
 * The targets of `routes`. The narrowest switch wins: the page `ssr`, then the group, then the app.
 * A page that `pages` does not hold has no facts, so its own switch and examples count as absent.
 * An example is a path without the locale segment, as the route pattern is.
 */
export function parityTargets(routes: readonly PageRoute[], pages: Readonly<Record<string, PageFacts | undefined>>, opts: TargetOptions): ParityTarget[] {
  const base = opts.base ?? '/';
  return routes.map((r): ParityTarget => {
    const facts = pages[r.page] ?? {};
    const target = { page: r.page, route: r.path };
    if ((facts.ssr ?? r.ssr ?? opts.appSsr) === false) return { ...target, status: 'client-rendered', urls: [] };
    const url = (path: string): string => underBase(base, withLocale(r, path, opts.localeSegment));
    if (!hasParams(r.path)) return { ...target, status: 'visit', urls: [url(r.path)] };
    const examples = facts.examples ?? [];
    if (examples.length === 0) return { ...target, status: 'skipped', urls: [] };
    return { ...target, status: 'visit', urls: examples.map(url) };
  });
}

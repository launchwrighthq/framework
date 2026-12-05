import type { App } from '@launchwrighthq/kernel';
import type { RouteEntry } from './routes.mts';

/** One page route of the route tables that `buildHonoApp` got, for the renderer and the client router. */
export interface PageRouteInfo {
  path: string;
  page: string;
  /** The client app of the enclosing group (`GroupOptions.app`). */
  app?: string;
  locales: 'prefix' | 'none';
  /** The `ssr` of the narrowest group. Undefined: the app value applies. */
  ssr?: boolean;
  groups: readonly string[];
}

// Process memory only: each replica builds its own Hono app and records its own page routes.
const recorded = new WeakMap<App, readonly PageRouteInfo[]>();

/** Records the page routes of `routes` for `app`. `buildHonoApp` calls it, with or without a page renderer. */
export function recordPageRoutes(app: App, routes: readonly RouteEntry[]): void {
  const pages = routes
    .filter((r) => r.kind === 'page' && r.page !== undefined)
    .map((r): PageRouteInfo => ({
      path: r.path,
      page: r.page as string,
      ...(r.app === undefined ? {} : { app: r.app }),
      locales: r.locales,
      ...(r.ssr === undefined ? {} : { ssr: r.ssr }),
      groups: r.groups,
    }));
  recorded.set(app, pages);
}

/** The page routes that `buildHonoApp` mounted for `app`, or none before it ran. */
export function pageRoutesOf(app: App): readonly PageRouteInfo[] {
  return recorded.get(app) ?? [];
}

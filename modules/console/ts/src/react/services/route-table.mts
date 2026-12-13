// The route table and the sidebar of the console, built from page meta, the operator's leaves,
// the installed modules and the console kind. Both come from one filter, so they cannot drift.
import type { ComponentType } from 'react';
import type { ConsolePageMeta, NavMeta, PageEntry } from './page.mts';
import { matchPath } from './router.tsx';

export interface ConsoleRoute {
  readonly path: string;
  readonly meta: ConsolePageMeta;
  readonly module: string | undefined;
  readonly component: ComponentType;
}

export interface NavItem extends NavMeta {
  readonly path: string;
  readonly order: number;
}

export interface NavGroup {
  readonly group: string;
  readonly items: readonly NavItem[];
}

export interface RouteTableInput {
  /** Generic pages first, project pages last. A later page with the same path replaces an earlier one. */
  pages: readonly PageEntry[];
  /** The leaves of the operator (`me.permissions`). */
  permissions: Iterable<string>;
  /** The installed modules (`me.modules`). */
  modules: Iterable<string>;
  /** True for the tenant console: `platform` pages are left out. */
  tenant: boolean;
  /** The order of the sidebar groups. Groups not in the list come after, by name. */
  groupOrder?: readonly string[];
}

export interface RouteTable {
  readonly routes: readonly ConsoleRoute[];
  readonly nav: readonly NavGroup[];
}

export const DEFAULT_GROUP_ORDER = ['overview', 'people', 'access', 'operations', 'content', 'integrations', 'commerce', 'growth', 'settings'];

/** Why a page is not in the table, or null when it is. */
export function exclusion(entry: PageEntry, held: ReadonlySet<string>, installed: ReadonlySet<string>, tenant: boolean): 'module' | 'permission' | 'scope' | null {
  if (entry.module !== undefined && !installed.has(entry.module)) return 'module';
  if (tenant && entry.page.meta.scope === 'platform') return 'scope';
  if (!tenant && entry.page.meta.scope === 'tenant') return 'scope';
  if (entry.page.meta.permission !== null && !held.has(entry.page.meta.permission)) return 'permission';
  return null;
}

/** Builds the route table and the sidebar. A page that the operator may not open is in neither. */
export function buildRouteTable(input: RouteTableInput): RouteTable {
  const held = new Set(input.permissions);
  const installed = new Set(input.modules);
  const byPath = new Map<string, ConsoleRoute>();
  for (const entry of input.pages) {
    if (exclusion(entry, held, installed, input.tenant) !== null) continue;
    const { meta } = entry.page;
    byPath.set(meta.path, { path: meta.path, meta, module: entry.module, component: entry.page.default });
  }
  const routes = [...byPath.values()];
  const groups = new Map<string, NavItem[]>();
  for (const r of routes) {
    if (r.meta.nav === undefined) continue;
    const item: NavItem = { ...r.meta.nav, path: r.path, order: r.meta.nav.order ?? 100 };
    groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  }
  const order = input.groupOrder ?? DEFAULT_GROUP_ORDER;
  const rank = (g: string): number => {
    const i = order.indexOf(g);
    return i < 0 ? order.length : i;
  };
  const nav = [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([group, items]) => ({ group, items: items.sort((a, b) => a.order - b.order || (a.label < b.label ? -1 : 1)) }));
  return { routes, nav };
}

/** The route of `pathname` with its params, or null. A route without params wins over one with params. */
export function resolveRoute(table: RouteTable, pathname: string): { route: ConsoleRoute; params: Record<string, string> } | null {
  let best: { route: ConsoleRoute; params: Record<string, string> } | null = null;
  for (const route of table.routes) {
    const params = matchPath(route.path, pathname);
    if (params === null) continue;
    if (best === null || Object.keys(params).length < Object.keys(best.params).length) best = { route, params };
  }
  return best;
}

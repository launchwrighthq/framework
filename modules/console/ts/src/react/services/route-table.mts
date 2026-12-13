// The route table and the sidebar of the console, built from page meta, the operator's leaves,
// the installed modules and the console kind. Both come from one filter, so they cannot drift.
import type { ComponentType } from 'react';
import { type ConsolePageMeta, type NavMeta, OPERATOR_KIND, type PageEntry } from './page.mts';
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
  /** The link: the path, with `?tab=<tab>` for an entry on a tab. */
  readonly href: string;
  /** The section of the page, when the page is in one. */
  readonly section?: string;
}

/** A sidebar parent: the entries of one group that name the same `parent`. */
export interface NavParent {
  /** `<group>:<parent>`, the key of its open state. */
  readonly id: string;
  readonly label: string;
  /** The icon of its first entry. */
  readonly icon?: string;
  readonly items: readonly NavItem[];
}

/** One line of a sidebar group: an entry, or a parent with its entries. */
export type NavEntry = { readonly item: NavItem } | { readonly parent: NavParent };

export interface NavGroup {
  readonly group: string;
  /** Every entry of the group, in order, the entries of a parent included. */
  readonly items: readonly NavItem[];
  /** The lines of the group: a parent stands at the place of its first entry. */
  readonly entries: readonly NavEntry[];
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
  /** The console kind of the bundle. Default `operator`. A page mounts only when its `kinds` list it. */
  kind?: string;
  /** The feature switches that are on (`me.features`). A page with a `feature` mounts only when it is here. */
  features?: Iterable<string>;
}

export interface RouteTable {
  readonly routes: readonly ConsoleRoute[];
  readonly nav: readonly NavGroup[];
}

export const DEFAULT_GROUP_ORDER = ['overview', 'people', 'access', 'operations', 'content', 'integrations', 'commerce', 'growth', 'settings'];

/** The console kind and the switches that are on, for `exclusion`. */
export interface KindFilter {
  kind: string;
  features: ReadonlySet<string>;
}

const OPERATOR_FILTER: KindFilter = { kind: OPERATOR_KIND, features: new Set() };

/** Why a page is not in the table, or null when it is. A page made without `consolePage` counts as an operator page. */
export function exclusion(
  entry: PageEntry,
  held: ReadonlySet<string>,
  installed: ReadonlySet<string>,
  tenant: boolean,
  filter: KindFilter = OPERATOR_FILTER,
): 'module' | 'kind' | 'feature' | 'permission' | 'scope' | null {
  if (!(entry.page.meta.kinds ?? [OPERATOR_KIND]).includes(filter.kind)) return 'kind';
  if (entry.module !== undefined && !installed.has(entry.module)) return 'module';
  if (entry.page.meta.feature !== undefined && !filter.features.has(entry.page.meta.feature)) return 'feature';
  if (tenant && entry.page.meta.scope === 'platform') return 'scope';
  if (!tenant && entry.page.meta.scope === 'tenant') return 'scope';
  if (entry.page.meta.permission !== null && !held.has(entry.page.meta.permission)) return 'permission';
  return null;
}

/** Builds the route table and the sidebar. A page that the operator may not open is in neither. */
export function buildRouteTable(input: RouteTableInput): RouteTable {
  const held = new Set(input.permissions);
  const installed = new Set(input.modules);
  const filter: KindFilter = { kind: input.kind ?? OPERATOR_KIND, features: new Set(input.features ?? []) };
  const byPath = new Map<string, ConsoleRoute>();
  for (const entry of input.pages) {
    if (exclusion(entry, held, installed, input.tenant, filter) !== null) continue;
    const { meta } = entry.page;
    byPath.set(meta.path, { path: meta.path, meta, module: entry.module, component: entry.page.default });
  }
  const routes = [...byPath.values()];
  const groups = new Map<string, NavItem[]>();
  for (const item of routes.flatMap(navItems)) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  const order = input.groupOrder ?? DEFAULT_GROUP_ORDER;
  const rank = (g: string): number => {
    const i = order.indexOf(g);
    return i < 0 ? order.length : i;
  };
  const nav = [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([group, items]) => navGroup(group, items.sort((a, b) => a.order - b.order || (a.label < b.label ? -1 : 1))));
  return { routes, nav };
}

/** The sidebar entries of a route: its `nav`, then each of its `navTabs`. */
function navItems(r: ConsoleRoute): NavItem[] {
  const metas = [...(r.meta.nav ? [r.meta.nav] : []), ...(r.meta.navTabs ?? [])];
  return metas.map((nav) => ({
    ...nav,
    path: r.path,
    order: nav.order ?? 100,
    href: nav.tab === undefined ? r.path : `${r.path}?tab=${encodeURIComponent(nav.tab)}`,
    ...(r.meta.section !== undefined ? { section: r.meta.section } : {}),
  }));
}

/** The lines of a group: the entries with one `parent` fold into one parent at the place of the first. */
function navGroup(group: string, items: readonly NavItem[]): NavGroup {
  const entries: NavEntry[] = [];
  const parents = new Map<string, NavItem[]>();
  for (const item of items) {
    if (item.parent === undefined) {
      entries.push({ item });
      continue;
    }
    const children = parents.get(item.parent);
    if (children !== undefined) {
      children.push(item);
      continue;
    }
    const own = [item];
    parents.set(item.parent, own);
    entries.push({ parent: { id: `${group}:${item.parent}`, label: item.parent, ...(item.icon !== undefined ? { icon: item.icon } : {}), items: own } });
  }
  return { group, items, entries };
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

/**
 * Where a user lands on `/` when no page answers it, for example a member without the overview
 * leaf: the first sidebar entry. Null when `/` has a page or the sidebar is empty.
 */
export function landingPath(table: RouteTable): string | null {
  if (resolveRoute(table, '/') !== null) return null;
  return table.nav[0]?.items[0]?.href ?? null;
}

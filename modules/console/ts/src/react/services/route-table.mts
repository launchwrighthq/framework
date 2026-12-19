// The route table and the sidebar of the console, built from page meta, the operator's leaves,
// the installed modules and the console kind. Both come from one filter, so they cannot drift.
import type { ComponentType } from 'react';
import type { ConsoleIconName } from './icons.tsx';
import { type ConsolePageMeta, type NavCount, type NavMeta, OPERATOR_KIND, type PageEntry } from './page.mts';
import { matchPath } from './router.tsx';
import { TOP_GROUPS, topEntry } from './top-entries.mts';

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
  /** The count of the badge, from `navCount` of the page. */
  readonly count?: NavCount;
}

/** A top entry with pages: the entries that name the same `parent`. With two pages or more, its pages are child links under it in the sidebar. */
export interface NavParent {
  /** `<group>:<parent>`. */
  readonly id: string;
  readonly label: string;
  /** The icon of the top entry of `CONSOLE_TOP_ENTRIES`, else the icon of its first page. */
  readonly icon?: ConsoleIconName;
  /** Its first page: the link of an entry with one page, and the page that a parent opens. */
  readonly href: string;
  readonly items: readonly NavItem[];
}

/** One line of a sidebar group: an entry, or a parent with its entries. */
export type NavEntry = { readonly item: NavItem } | { readonly parent: NavParent };

export interface NavGroup {
  readonly group: string;
  /** Every entry of the group, in order, the entries of a parent included. */
  readonly items: readonly NavItem[];
  /** The lines of the group: a known top entry stands at its `order`, another parent at the place of its first page. */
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

/** The groups of the top entries first, then the groups of pages that name no top entry yet. */
export const DEFAULT_GROUP_ORDER = [...TOP_GROUPS, 'people', 'access', 'operations', 'content', 'integrations', 'commerce', 'growth', 'settings'];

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

/** The sidebar entries of a route: its `nav`, then each of its `navTabs`. A page under a known top entry takes the group of the entry. */
function navItems(r: ConsoleRoute): NavItem[] {
  const metas = [...(r.meta.nav ? [r.meta.nav] : []), ...(r.meta.navTabs ?? [])];
  return metas.map((nav) => ({
    ...nav,
    group: (nav.parent === undefined ? undefined : topEntry(nav.parent)?.group) ?? nav.group,
    path: r.path,
    order: nav.order ?? 100,
    href: nav.tab === undefined ? r.path : `${r.path}?tab=${encodeURIComponent(nav.tab)}`,
    ...(r.meta.section !== undefined ? { section: r.meta.section } : {}),
    ...(r.meta.navCount !== undefined ? { count: r.meta.navCount } : {}),
  }));
}

/** A parent from its pages: a known top entry gives the label, the icon and the place. */
function navParent(group: string, name: string, items: NavItem[]): { parent: NavParent; order: number } {
  const top = topEntry(name);
  const first = items[0] as NavItem;
  const icon = top?.icon ?? first.icon;
  return {
    parent: { id: `${group}:${name}`, label: top?.label ?? name, ...(icon !== undefined ? { icon } : {}), href: first.href, items },
    order: top?.order ?? first.order,
  };
}

/** The lines of a group: the entries with one `parent` fold into one top entry, in the place of the entry. */
function navGroup(group: string, items: readonly NavItem[]): NavGroup {
  const lines: Array<{ entry: NavEntry; order: number; index: number }> = [];
  const parents = new Map<string, { index: number; items: NavItem[] }>();
  items.forEach((item, index) => {
    if (item.parent === undefined) lines.push({ entry: { item }, order: item.order, index });
    else if (parents.has(item.parent)) parents.get(item.parent)?.items.push(item);
    else parents.set(item.parent, { index, items: [item] });
  });
  for (const [name, own] of parents) {
    const { parent, order } = navParent(group, name, own.items);
    lines.push({ entry: { parent }, order, index: own.index });
  }
  const entries = lines.sort((a, b) => a.order - b.order || a.index - b.index).map((line) => line.entry);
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

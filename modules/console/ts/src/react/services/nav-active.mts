// The active sidebar entry of a location. The sidebar and the breadcrumb read the same answer, so
// a section tab or a detail page lights the same entry in both.
import { type NavItem, type NavParent, resolveRoute, type RouteTable } from './route-table.mts';

export interface NavLocation {
  pathname: string;
  /** The query text with its `?`, or empty. */
  search?: string;
}

/** True when `prefix` is `pathname` or a parent path of it, on a segment boundary. `/` is the prefix of no path. */
function underPath(prefix: string, pathname: string): boolean {
  return prefix !== '/' && !prefix.includes(':') && (pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** Of the entries on one page, the entry on the current tab, else the entry with no tab, else the first. */
function byTab(items: readonly NavItem[], tab: string | null): NavItem | null {
  return items.find((i) => tab !== null && i.tab === tab) ?? items.find((i) => i.tab === undefined) ?? items[0] ?? null;
}

/**
 * The sidebar entry of a location, or null. The first match wins: an entry of the current page,
 * an entry of the page's section, then the entry with the longest path that is a parent path of
 * the location. Among entries of one page, the `tab` query value picks the entry on that tab.
 */
export function activeNavItem(location: NavLocation, table: RouteTable): NavItem | null {
  const items = table.nav.flatMap((g) => g.items);
  const tab = new URLSearchParams(location.search ?? '').get('tab');
  const route = resolveRoute(table, location.pathname)?.route;
  if (route !== undefined) {
    const own = byTab(items.filter((i) => i.path === route.path), tab);
    if (own !== null) return own;
    const { section } = route.meta;
    const inSection = section === undefined ? null : byTab(items.filter((i) => i.section === section), tab);
    if (inSection !== null) return inSection;
  }
  let longest: NavItem[] = [];
  for (const item of items) {
    if (!underPath(item.path, location.pathname)) continue;
    const length = longest[0]?.path.length ?? -1;
    if (item.path.length > length) longest = [item];
    else if (item.path.length === length) longest.push(item);
  }
  return byTab(longest, tab);
}

/** The sidebar parent that holds `item`, or null. */
export function navParentOf(table: RouteTable, item: NavItem | null): NavParent | null {
  if (item === null || item.parent === undefined) return null;
  for (const group of table.nav) {
    for (const entry of group.entries) if ('parent' in entry && entry.parent.items.includes(item)) return entry.parent;
  }
  return null;
}

/**
 * The top entry whose tabs show over the page at `routePath`: the parent of the lit entry with two
 * pages or more, when the route is one of them. A detail page under an entry shows no tabs.
 */
export function tabParentOf(table: RouteTable, item: NavItem | null, routePath: string | undefined): NavParent | null {
  const parent = navParentOf(table, item);
  if (parent === null || parent.items.length < 2) return null;
  return parent.items.some((i) => i.path === routePath) ? parent : null;
}

/** The breadcrumb labels: empty labels and a label equal to the one before it are left out. */
export function crumbTrail(labels: readonly string[]): string[] {
  const trail: string[] = [];
  for (const label of labels) if (label !== '' && label !== trail[trail.length - 1]) trail.push(label);
  return trail;
}

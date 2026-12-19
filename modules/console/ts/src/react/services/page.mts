// Console pages. The `meta` of a page drives the sidebar, the route and the
// permission check. A page whose permission the operator does not hold is in neither the
// sidebar nor the route table.
import type { ComponentType } from 'react';
import type { ConsoleClient } from './client.mts';
import { checkIcon, type ConsoleIconName } from './icons.tsx';
import { ConsoleKitError } from './kit-error.mts';

const LEAF = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/;
const KIND = /^[a-z][a-z0-9-]*$/;

/** The console kind of the operator console. A page without `kinds` is an operator page. */
export const OPERATOR_KIND = 'operator';
// `/`, or segments `/name` and `/:param`, with an optional last `/:name?`.
const PATH = /^(?=\/)(?:\/|(?:\/(?:[a-z0-9-]+|:[a-zA-Z][a-zA-Z0-9]*))*(?:\/:[a-zA-Z][a-zA-Z0-9]*\?)?)$/;

/** Where a page may run. `platform` pages never go into the tenant console bundle. */
export type PageScope = 'platform' | 'tenant' | 'both';

export interface NavMeta {
  /** The sidebar group, for example `overview`, `access`, `operations`, `integrations`. */
  group: string;
  /** A label or an i18n key such as `console.nav.audit`. */
  label: string;
  /** An icon of the console set. A name outside the set fails the type check and `consolePage`. */
  icon?: ConsoleIconName;
  /** The place in the group, smaller first. Default 100. */
  order?: number;
  /**
   * The top entry that holds the page: an id of `CONSOLE_TOP_ENTRIES`, or a label of a product
   * entry. A top entry with two pages or more shows its pages as child links under it in the
   * sidebar, each with its `label`. A page with no parent is a top entry of its own.
   */
  parent?: string;
  /** The value of the `tab` query key: the entry opens the page at `?tab=<tab>`. */
  tab?: string;
}

/** Reads the count of the badge of a sidebar entry, for example the requests that wait. Null shows no badge. */
export type NavCount = (client: ConsoleClient, signal: AbortSignal) => Promise<number | null>;

/** A sidebar entry that opens its page on one tab. */
export type NavTabMeta = NavMeta & { tab: string };

/** The tab of a page in the tab bar of its section. */
export interface ConsoleTab {
  /** A label or an i18n key. */
  label: string;
  /** The place in the bar, smaller first. Default 100. */
  order?: number;
}

export interface ConsolePageMeta {
  /** The route: `/roles`, `/approvals/:id`, or `/groups/:id/:tab?` with an optional last tab segment. */
  readonly path: string;
  /** The leaf that opens the page, or null for any operator with `console.enter`. */
  readonly permission: string | null;
  /** The sidebar entry. Absent: the page has a route and no sidebar entry (a detail page). */
  readonly nav?: NavMeta;
  /** More sidebar entries of the page, each on its own `?tab=` value. */
  readonly navTabs?: readonly NavTabMeta[];
  /** The page title in the header. Default: the nav label. */
  readonly title?: string;
  /** One muted line under the page title. A label or an i18n key. */
  readonly description?: string;
  /** Default `both`. */
  readonly scope: PageScope;
  /** The section id: pages with one section share a tab bar. A label or an i18n key. Give it with `tab`. */
  readonly section?: string;
  readonly tab?: ConsoleTab;
  /** The console kinds that mount the page, for example `['partner']`. Default `['operator']`. */
  readonly kinds?: readonly string[];
  /** A feature switch of the organisation (`me.features`). Off: the page is in neither the sidebar nor the route table. */
  readonly feature?: string;
  /** The count of the pill on the sidebar entry of the page. A closed parent shows the sum of its pages. */
  readonly navCount?: NavCount;
}

export type ConsolePageInput = Omit<ConsolePageMeta, 'scope'> & { scope?: PageScope };

/** Throws for an empty `parent` or `tab` of a sidebar entry, an icon outside the set, a `navTabs` entry without `tab` and a `navCount` that is no function. */
function checkNav(meta: ConsolePageInput): void {
  for (const nav of [...(meta.nav ? [meta.nav] : []), ...(meta.navTabs ?? [])]) {
    if (nav.parent === '' || nav.tab === '') throw new Error(`Console page ${meta.path}: a sidebar entry has an empty "parent" or "tab".`);
    if (nav.icon !== undefined) checkIcon(nav.icon, `Console page ${meta.path}`);
  }
  if (meta.navCount !== undefined && typeof meta.navCount !== 'function') {
    throw new ConsoleKitError('console.page.nav_count', `Console page ${meta.path}: "navCount" is a function that reads the count of the badge.`);
  }
  if ((meta.navTabs ?? []).some((nav) => nav.tab === undefined)) throw new Error(`Console page ${meta.path}: each "navTabs" entry needs a "tab".`);
}

/**
 * Declares the meta of a page. Throws for a path that is not `/a/b/:id` (with an optional last
 * `/:tab?`), for a permission that is not a leaf such as `area.verb`, for `section` without
 * `tab` or `tab` without `section`, for a sidebar entry with an empty `parent` or `tab` or an
 * unknown icon, for an empty or bad `kinds` list, and for an empty `feature`. The bundler takes a call as pure, so a
 * page module that no entry of a bundle uses leaves the bundle.
 */
/* @__NO_SIDE_EFFECTS__ */
export function consolePage(meta: ConsolePageInput): ConsolePageMeta {
  if (!PATH.test(meta.path)) {
    throw new Error(`Console page path "${meta.path}" is not valid. Use lower case segments and :params, for example /roles, /approvals/:id or /groups/:id/:tab?.`);
  }
  if ((meta.section === undefined) !== (meta.tab === undefined) || meta.section === '' || meta.tab?.label === '') {
    throw new Error(`Console page ${meta.path}: give both "section" and "tab", with a non-empty section and tab label.`);
  }
  if (meta.permission !== null && !LEAF.test(meta.permission)) {
    throw new Error(`Console page ${meta.path}: permission "${meta.permission}" is not a leaf such as area.verb.`);
  }
  if (meta.kinds !== undefined && (meta.kinds.length === 0 || meta.kinds.some((k) => !KIND.test(k)))) {
    throw new Error(`Console page ${meta.path}: "kinds" lists one or more console kinds such as operator or partner.`);
  }
  if (meta.feature === '') throw new Error(`Console page ${meta.path}: "feature" is empty.`);
  checkNav(meta);
  return Object.freeze({ ...meta, scope: meta.scope ?? 'both', kinds: Object.freeze([...(meta.kinds ?? [OPERATOR_KIND])]) });
}

/** A page file: `export const meta = consolePage(...)` and a default component. */
export interface ConsolePageModule {
  readonly meta: ConsolePageMeta;
  readonly default: ComponentType;
}

/** A page and the module that gives it. A page with no module is a project page and is always installed. */
export interface PageEntry {
  readonly module?: string;
  readonly page: ConsolePageModule;
}

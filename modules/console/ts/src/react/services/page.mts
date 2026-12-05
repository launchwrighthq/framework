// Console pages. The `meta` of a page drives the sidebar, the route and the
// permission check. A page whose permission the operator does not hold is in neither the
// sidebar nor the route table.
import type { ComponentType } from 'react';

const LEAF = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/;
// `/`, or segments `/name` and `/:param`, with an optional last `/:name?`.
const PATH = /^(?=\/)(?:\/|(?:\/(?:[a-z0-9-]+|:[a-zA-Z][a-zA-Z0-9]*))*(?:\/:[a-zA-Z][a-zA-Z0-9]*\?)?)$/;

/** Where a page may run. `platform` pages never go into the tenant console bundle. */
export type PageScope = 'platform' | 'tenant' | 'both';

export interface NavMeta {
  /** The sidebar group, for example `overview`, `access`, `operations`, `integrations`. */
  group: string;
  /** A label or an i18n key such as `console.nav.audit`. */
  label: string;
  /** An icon name of the console icon set. */
  icon?: string;
  /** The place in the group, smaller first. Default 100. */
  order?: number;
}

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
  /** The page title in the header. Default: the nav label. */
  readonly title?: string;
  /** Default `both`. */
  readonly scope: PageScope;
  /** The section id: pages with one section share a tab bar. A label or an i18n key. Give it with `tab`. */
  readonly section?: string;
  readonly tab?: ConsoleTab;
}

export type ConsolePageInput = Omit<ConsolePageMeta, 'scope'> & { scope?: PageScope };

/**
 * Declares the meta of a page. Throws for a path that is not `/a/b/:id` (with an optional last
 * `/:tab?`), for a permission that is not a leaf such as `area.verb`, and for `section` without
 * `tab` or `tab` without `section`.
 */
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
  return Object.freeze({ ...meta, scope: meta.scope ?? 'both' });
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

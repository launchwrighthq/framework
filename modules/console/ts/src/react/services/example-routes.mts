// The routes that the example recorder visits: each sidebar entry of the console for an operator
// who holds every leaf, module and switch of the pages, then each section tab page that no sidebar
// entry opens, then each UI elements page.
import type { ConsoleAppProps } from './app.tsx';
import { sectionPages, sectionTabs } from './page-sections.tsx';
import { buildRouteTable, type RouteTable } from './route-table.mts';
import { storyGroups, uiElementsPath } from './story-groups.mts';

/** The parts of the `ConsoleApp` props that decide the sidebar. */
export type ExampleApp = Pick<ConsoleAppProps, 'pages' | 'kind' | 'tenant'>;

/** The route table of `app` for an operator who holds every leaf, module and switch of the pages. */
function fullTable(app: ExampleApp): RouteTable {
  const pages = sectionPages(app.pages);
  const metas = pages.map((e) => e.page.meta);
  return buildRouteTable({
    pages,
    permissions: metas.flatMap((m) => (m.permission === null ? [] : [m.permission])),
    modules: pages.flatMap((e) => (e.module === undefined ? [] : [e.module])),
    features: metas.flatMap((m) => (m.feature === undefined ? [] : [m.feature])),
    tenant: app.tenant ?? false,
    ...(app.kind !== undefined ? { kind: app.kind } : {}),
  });
}

/** The sidebar links of `app`, each with its `?tab=` query, in sidebar order. A link with a path param is left out. */
export function sidebarRoutes(app: ExampleApp): string[] {
  const links = fullTable(app).nav.flatMap((group) => group.items.map((item) => item.href));
  return [...new Set(links.filter((href) => !href.includes('/:')))];
}

/** The tab pages of each section bar that `app` mounts, in bar order. A tab with a path param is left out. */
export function sectionTabRoutes(app: ExampleApp): string[] {
  const mounted = new Set(fullTable(app).routes.map((r) => r.path));
  const tabs = [...sectionTabs(app.pages).values()].flat();
  return [...new Set(tabs.map((tab) => tab.path).filter((path) => mounted.has(path) && !path.includes('/:')))];
}

/** The sidebar links of `app`, then the section tab pages that no sidebar link opens, then the UI elements page of each story group. */
export function exampleRoutes(app: ExampleApp, stories: readonly { group: string }[]): string[] {
  const sidebar = sidebarRoutes(app);
  const tabs = sectionTabRoutes(app).filter((path) => !sidebar.includes(path));
  return [...sidebar, ...tabs, ...storyGroups(stories).map(uiElementsPath)];
}

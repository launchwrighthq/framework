// The routes that the example recorder visits: each sidebar entry of the console for an operator
// who holds every leaf, module and switch of the pages, then each UI elements page.
import type { ConsoleAppProps } from './app.tsx';
import { sectionPages } from './page-sections.tsx';
import { buildRouteTable } from './route-table.mts';
import { storyGroups, uiElementsPath } from './story-groups.mts';

/** The parts of the `ConsoleApp` props that decide the sidebar. */
export type ExampleApp = Pick<ConsoleAppProps, 'pages' | 'kind' | 'tenant'>;

/** The sidebar links of `app`, each with its `?tab=` query, in sidebar order. A link with a path param is left out. */
export function sidebarRoutes(app: ExampleApp): string[] {
  const pages = sectionPages(app.pages);
  const metas = pages.map((e) => e.page.meta);
  const table = buildRouteTable({
    pages,
    permissions: metas.flatMap((m) => (m.permission === null ? [] : [m.permission])),
    modules: pages.flatMap((e) => (e.module === undefined ? [] : [e.module])),
    features: metas.flatMap((m) => (m.feature === undefined ? [] : [m.feature])),
    tenant: app.tenant ?? false,
    ...(app.kind !== undefined ? { kind: app.kind } : {}),
  });
  const links = table.nav.flatMap((group) => group.items.map((item) => item.href));
  return [...new Set(links.filter((href) => !href.includes('/:')))];
}

/** The sidebar links of `app`, then the UI elements page of each story group. */
export function exampleRoutes(app: ExampleApp, stories: readonly { group: string }[]): string[] {
  return [...sidebarRoutes(app), ...storyGroups(stories).map(uiElementsPath)];
}

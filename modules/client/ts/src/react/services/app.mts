// The app tree of a React page, the same on the server and in the browser: the server facts, the
// Mini App context, and one `react-router` data route whose loader gives the view of the outlet.
// The server renders it with the static router, the browser hydrates it with the browser router.
import type { ServerFacts } from '@launchwrighthq/ui';
import { FactsProvider, useMounted } from '@launchwrighthq/ui/react';
import { type ComponentType, createElement, type ReactNode, useEffect, useLayoutEffect } from 'react';
import { type LoaderFunction, type RouteObject, useLoaderData } from 'react-router';
import type { MiniApp } from '../../services/mini-app.mts';
import type { RootModule } from '../../services/page.mts';
import type { PageView } from '../../services/router.mts';
import type { ReactPage } from './renderer.mts';
import { MiniAppContext } from './session-gate.mts';

/** The id of the one data route: its loader data is the view of the outlet. */
export const PAGE_ROUTE_ID = 'lw-page';

type Wrapper = ComponentType<{ children?: ReactNode }>;

/** The markup of a view: the page, its fallback, or the 404 or error page of `root`. */
function viewMarkup(view: PageView<ReactPage>, root: RootModule<ReactPage> | undefined): ReactNode {
  const page = (component: ReactPage | undefined): ReactNode => (component === undefined ? null : createElement(component, { ...view.props, key: view.key }));
  switch (view.content) {
    case 'page':
      return page(view.mod?.default);
    case 'fallback':
      return page(view.mod?.fallback);
    case 'not-found':
      return root?.notFound === undefined ? 'Not found' : page(root.notFound);
    case 'error':
      return root?.error === undefined ? 'Something went wrong' : page(root.error);
  }
}

interface OutletProps {
  root?: RootModule<ReactPage> | undefined;
  /** Sees each view after the browser shows it. */
  onShown?: ((view: PageView<ReactPage>) => void) | undefined;
}

/** The page outlet: `root.default` around the view of the loader data. */
function PageOutlet({ root, onShown }: OutletProps): ReactNode {
  const view = useLoaderData() as PageView<ReactPage>;
  useLayoutEffect(() => onShown?.(view), [view, onShown]);
  const content = viewMarkup(view, root);
  const wrapper = root?.default as Wrapper | undefined;
  return wrapper === undefined ? content : createElement(wrapper, null, content);
}

/** The route table of the router: one route for every path, with the loader of the views. */
export function pageRoutes(loader: LoaderFunction, root: RootModule<ReactPage> | undefined, onShown?: (view: PageView<ReactPage>) => void): RouteObject[] {
  return [{ id: PAGE_ROUTE_ID, path: '*', loader, element: createElement(PageOutlet, { root, onShown }) }];
}

export interface ReactAppProps {
  facts: ServerFacts;
  locale: string;
  miniApp?: MiniApp | undefined;
  /** Called once after the first commit: the end of the hydration. */
  onHydrated?: (() => void) | undefined;
  /** The router provider. */
  children?: ReactNode;
}

/** The app tree around the router: `FactsProvider` and the Mini App context. */
export function ReactApp({ facts, locale, miniApp, onHydrated, children }: ReactAppProps): ReactNode {
  useEffect(() => onHydrated?.(), [onHydrated]);
  return createElement(FactsProvider, { facts, locale }, createElement(MiniAppContext.Provider, { value: miniApp }, children));
}

export interface ClientOnlyProps {
  /** Rendered on the server and during the hydration. Give it the final size: a width and a height, or an `aspect-ratio`. */
  fallback?: ReactNode;
  children?: ReactNode;
}

/** The box around a `ClientOnly`: display `contents`, so it adds no layout. The parity check masks it and checks its size. */
const CLIENT_ONLY_BOX = { 'data-lw-client-only': '', style: { display: 'contents' } } as const;

/** Renders `fallback` on the server and during the hydration, and `children` after mount: for a part that needs the browser. */
export function ClientOnly({ fallback, children }: ClientOnlyProps): ReactNode {
  return createElement('div', CLIENT_ONLY_BOX, useMounted() ? (children ?? null) : (fallback ?? null));
}

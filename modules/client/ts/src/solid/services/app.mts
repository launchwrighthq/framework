// The app tree of a Solid page, the same on the server and in the browser: the server facts, the
// Mini App context, `@solidjs/router` and the page outlet. The browser hydrates the tree that the
// server rendered, so both sides build it with the same components in the same order.
import { FactsProvider, useMounted } from '@launchwrighthq/ui/solid';
import type { ServerFacts } from '@launchwrighthq/ui';
import { type Location, type Navigator, Route, Router, type RouteSectionProps, useLocation, useNavigate } from '@solidjs/router';
import { type Accessor, type Component, createComponent, createMemo, type JSX, Show, untrack } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { MiniApp } from '../../services/mini-app.mts';
import type { RootModule } from '../../services/page.mts';
import type { PageView } from '../../services/router.mts';
import type { SolidPage } from './renderer.mts';
import { MiniAppContext } from './session-gate.mts';

/** The router of the browser tree, for the start code. */
export interface RouterHandle {
  navigate: Navigator;
  location: Location;
}

export interface SolidAppProps {
  /** The view in the outlet. */
  view: Accessor<PageView<SolidPage>>;
  root?: RootModule<SolidPage> | undefined;
  facts: ServerFacts;
  locale: string;
  /** False keeps the payload facts after mount: the dev text check renders the tree a second time. */
  live: boolean;
  miniApp?: MiniApp | undefined;
  /** The path and query of the request: the server router renders at it. Absent in the browser. */
  url?: string;
  /** Gets the router of the browser tree. */
  connect?: (router: RouterHandle) => void;
}

type Wrapper = Component<{ children?: JSX.Element }>;

/** The markup of a view: the page, its fallback, or the 404 or error page of `root`. */
function viewMarkup(view: PageView<SolidPage>, root: RootModule<SolidPage> | undefined): JSX.Element {
  const page = (component: SolidPage | undefined): JSX.Element => (component === undefined ? null : createComponent(component, view.props));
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

/** The page outlet: one page tree per view. A new view builds its tree, the last one goes. */
function Outlet(props: { view: Accessor<PageView<SolidPage>>; root?: RootModule<SolidPage> | undefined; connect?: ((router: RouterHandle) => void) | undefined }): JSX.Element {
  if (props.connect !== undefined) props.connect({ navigate: useNavigate(), location: useLocation() });
  const markup = createMemo(() => {
    const view = props.view();
    return untrack(() => viewMarkup(view, props.root));
  });
  return markup as unknown as JSX.Element;
}

/** The app tree: `FactsProvider`, the Mini App context, the router with one route, and `root.default` around the outlet. */
export function SolidApp(props: SolidAppProps): JSX.Element {
  const wrapper = props.root?.default as Wrapper | undefined;
  const section = (p: RouteSectionProps): JSX.Element =>
    wrapper === undefined
      ? p.children
      : createComponent(wrapper, {
          get children() {
            return p.children;
          },
        });
  const outlet = (): JSX.Element => createComponent(Outlet, { view: props.view, root: props.root, connect: props.connect });
  return createComponent(FactsProvider, {
    facts: props.facts,
    locale: props.locale,
    live: props.live,
    get children() {
      return createComponent(MiniAppContext.Provider, {
        value: props.miniApp,
        get children() {
          return createComponent(Router, {
            ...(props.url === undefined ? {} : { url: props.url }),
            explicitLinks: true,
            root: section,
            get children() {
              return createComponent(Route, { path: '*all', component: outlet });
            },
          });
        },
      });
    },
  });
}

export interface ClientOnlyProps {
  /** Rendered on the server and during the hydration. Give it the final size: a width and a height, or an `aspect-ratio`. */
  fallback?: JSX.Element;
  children: JSX.Element;
}

/** Renders `fallback` on the server and during the hydration, and `children` after mount: for a part that needs the browser. */
export function ClientOnly(props: ClientOnlyProps): JSX.Element {
  const mounted = useMounted();
  const BooleanShow = Show as Component<{ when: boolean; fallback?: JSX.Element; children: JSX.Element }>;
  // The box (display `contents`) adds no layout. The parity check masks it and checks its size.
  return createComponent(Dynamic, {
    component: 'div',
    style: 'display:contents',
    'data-lw-client-only': '',
    get children() {
      return createComponent(BooleanShow, {
        get when() {
          return mounted();
        },
        get fallback() {
          return props.fallback;
        },
        get children() {
          return props.children;
        },
      });
    },
  });
}

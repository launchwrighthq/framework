// The React client entry: hydrate the server document with the browser router of `react-router`
// in data mode, then navigate in the browser. The route loader loads the page module and runs
// `load` before the outlet swaps, so no document request follows.
import { createElement } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { createBrowserRouter, type LoaderFunctionArgs, redirect, RouterProvider } from 'react-router';
import {
  firstLineOf,
  type HydrationMismatch,
  markHydrated,
  mismatchError,
  type PreparedClient,
  prepareClient,
  type StartClientOptions,
  type StartedClient,
} from '../../services/hydration.mts';
import { applyHead, createScrollMemory, interceptLinks, loadView, type PageView, routable } from '../../services/router.mts';
import { routeMiniAppStart } from '../../services/start-param.mts';
import { PAGE_ROUTE_ID, pageRoutes, ReactApp } from './app.mts';
import { NewVersionNotice } from './client.mts';
import type { ReactPage } from './renderer.mts';

/** Mounts the new-version notice after `#app`. */
function mountNotice(c: PreparedClient<ReactPage>): () => void {
  const host = c.doc.createElement('div');
  host.id = 'lw-new-version';
  c.doc.body.append(host);
  const root = createRoot(host);
  root.render(createElement(NewVersionNotice, { watch: c.release }));
  return () => {
    root.unmount();
    host.remove();
  };
}

/** The view of the first render: the payload, or for a document with no markup the view that `load` gives. */
async function firstView(c: PreparedClient<ReactPage>, markup: boolean): Promise<PageView<ReactPage>> {
  if (markup) return c.view;
  const outcome = await loadView(c.source, new URL(c.win.location.href));
  if (outcome.kind === 'view') return outcome.view;
  if (outcome.kind === 'redirect') c.win.location.assign(new URL(outcome.location, c.win.location.href).href);
  return { ...c.view, content: 'error' };
}

/**
 * Starts the React client of a server document. It hydrates `#app` with the browser router on the
 * route of the payload: the first render reads the payload facts and data and runs no `load`. A
 * page that the server sent with its fallback then loads and renders in the browser. A link to a
 * page of the route table runs the route loader: the page module, then `load` with the browser API
 * client. `redirect()` navigates again, `notFound()` shows the 404 page, and the outlet swaps,
 * writes the head and scrolls: to the top, or to the saved position on back and forward.
 *
 * React renders a mismatched tree again on the client and calls `onRecoverableError`. Each such
 * error goes to the report. In dev the start then throws `client.hydration.mismatch`.
 */
export async function startClient(opts: StartClientOptions<ReactPage>): Promise<StartedClient> {
  const c = await prepareClient(opts);
  const { doc, win, payload } = c;
  const markup = payload.ssr || payload.content === 'fallback';
  const first = await firstView(c, markup);
  let shown = first;
  const memory = createScrollMemory(win, first.key);

  const onShown = (view: PageView<ReactPage>): void => {
    const moved = view.key !== shown.key;
    shown = view;
    if (view === first) return;
    if (view.head !== undefined) applyHead(doc, view.head);
    if (moved) memory.arrive(view.key, win.location.hash);
  };
  const loader = async ({ request }: LoaderFunctionArgs): Promise<PageView<ReactPage>> => {
    const url = new URL(request.url);
    try {
      const outcome = await loadView(c.source, url);
      if (outcome.kind === 'redirect') throw redirect(outcome.location);
      if (outcome.kind === 'view') return outcome.view;
    } catch (cause) {
      if (cause instanceof Response) throw cause;
      // A page module that does not load, for example after a deploy: the document gets the new build.
      console.error(`[launchwright] The page of ${url.pathname} did not load in the browser; loading the document`, cause);
    }
    win.location.assign(url.href);
    return shown;
  };
  const router = createBrowserRouter(pageRoutes(loader, opts.root, onShown), { hydrationData: { loaderData: { [PAGE_ROUTE_ID]: first } }, window: win });

  let hydrated!: () => void;
  const ready = new Promise<void>((resolve) => {
    hydrated = resolve;
  });
  const mismatches: HydrationMismatch[] = [];
  const app = createElement(ReactApp, { facts: payload.facts, locale: payload.locale, miniApp: c.miniApp, onHydrated: hydrated }, createElement(RouterProvider, { router }));
  let root: Root;
  if (markup) {
    root = hydrateRoot(c.host, app, {
      onRecoverableError(error) {
        const m: HydrationMismatch = { page: payload.page, library: 'react', kind: 'recoverable', message: firstLineOf(error), node: firstLineOf(error), error };
        mismatches.push(m);
        c.report(m);
      },
    });
  } else {
    c.host.textContent = '';
    root = createRoot(c.host);
    root.render(app);
  }
  await ready;
  const mismatch = mismatches[0];
  if (c.dev && mismatch !== undefined) throw mismatchError(mismatch);
  markHydrated(win);

  const scroll = memory;
  let busy = false;
  const unsubscribe = router.subscribe((state) => {
    const loading = state.navigation.state !== 'idle';
    if (loading && !busy) scroll.leave();
    busy = loading;
  });
  if (payload.content === 'fallback') void router.revalidate();
  const stopLinks = interceptLinks(doc, (url) => {
    if (!routable(c.source, url)) return false;
    void router.navigate(`${url.pathname}${url.search}${url.hash}`);
    return true;
  });
  const stopNotice = opts.notice === false ? undefined : mountNotice(c);
  const stopStart = c.miniApp === undefined ? undefined : routeMiniAppStart({ win, miniApp: c.miniApp, base: payload.base, navigate: (href) => void router.navigate(href, { replace: true }) });
  return {
    payload,
    release: c.release,
    ...(c.miniApp === undefined ? {} : { miniApp: c.miniApp }),
    navigate: async (href) => {
      const url = new URL(href, win.location.href);
      await router.navigate(`${url.pathname}${url.search}${url.hash}`);
    },
    dispose() {
      stopLinks();
      stopNotice?.();
      stopStart?.();
      unsubscribe();
      scroll.dispose();
      root.unmount();
      router.dispose();
    },
  };
}

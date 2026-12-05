// The Solid client entry: hydrate the server document with the router, then navigate in the
// browser. A link loads the page module and runs `load` before the outlet swaps, so no document
// request follows.
import { createComponent, createEffect, createSignal, type JSX, on } from 'solid-js';
import { hydrate, render } from 'solid-js/web';
import {
  firstDifference,
  firstLineOf,
  type HydrationMismatch,
  markHydrated,
  mismatchError,
  type PreparedClient,
  prepareClient,
  type StartClientOptions,
  type StartedClient,
  visibleText,
} from '../../services/hydration.mts';
import { applyHead, createScrollMemory, interceptLinks, type LoadOutcome, loadView, type PageView, routable } from '../../services/router.mts';
import { routeMiniAppStart } from '../../services/start-param.mts';
import { type RouterHandle, SolidApp } from './app.mts';
import { NewVersionNotice } from './client.mts';
import type { SolidPage } from './renderer.mts';

export interface SolidStartOptions extends StartClientOptions<SolidPage> {
  /**
   * After the hydration, render the tree once more into a detached element and compare its text
   * with the server text, because Solid hydration does not check text. Default true. The second
   * render runs the component code again and keeps the payload facts.
   */
  checkText?: boolean;
}

/** Redirects that one navigation follows before it makes a document request. */
const MAX_REDIRECTS = 5;

type Tree = (live: boolean, routed: boolean) => () => JSX.Element;

function isMismatch(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith('Hydration Mismatch');
}

/** The hydration key in the message of a Solid structure mismatch. */
function hydrationKey(err: unknown): string | undefined {
  const key = /hydration key: (\S+)/.exec(firstLineOf(err))?.[1];
  return key === undefined ? undefined : `hydration key ${key}`;
}

/**
 * Hydrates the server markup. A structure mismatch and, with `check`, a text mismatch go to the
 * report. Dev then throws `client.hydration.mismatch` and leaves the server markup. Production
 * renders the tree on the client in place of the server markup.
 */
function hydrateTree(c: PreparedClient<SolidPage>, tree: Tree, check: boolean): () => void {
  const page = c.payload.page;
  const serverText = visibleText(c.host);
  const fail = (m: HydrationMismatch): (() => void) => {
    c.report(m);
    if (c.dev) throw mismatchError(m);
    c.host.textContent = '';
    return render(tree(true, true), c.host);
  };
  let dispose: () => void;
  try {
    dispose = hydrate(tree(true, true), c.host);
  } catch (error) {
    if (!isMismatch(error)) throw error;
    const node = hydrationKey(error);
    return fail({ page, library: 'solid', kind: 'structure', message: firstLineOf(error), ...(node === undefined ? {} : { node }), error });
  }
  if (!check) return dispose;
  const probe = c.doc.createElement('div');
  const disposeProbe = render(tree(false, false), probe);
  const clientText = visibleText(probe);
  disposeProbe();
  if (clientText === serverText) return dispose;
  const mismatch: HydrationMismatch = {
    page,
    library: 'solid',
    kind: 'text',
    message: 'the client renders other text than the server sent',
    node: firstDifference(serverText, clientText),
    expected: serverText,
    actual: clientText,
  };
  if (!c.dev) dispose();
  return fail(mismatch);
}

/** Mounts the new-version notice after `#app`. */
function mountNotice(c: PreparedClient<SolidPage>): () => void {
  const host = c.doc.createElement('div');
  host.id = 'lw-new-version';
  c.doc.body.append(host);
  const dispose = render(() => createComponent(NewVersionNotice, { watch: c.release }), host);
  return () => {
    dispose();
    host.remove();
  };
}

/**
 * Starts the Solid client of a server document. It hydrates `#app` with the router on the route of
 * the payload: the first render reads the payload facts and data and runs no `load`. A page that
 * the server sent with its fallback then loads and renders in the browser. A link to a page of
 * the route table loads the page module, runs `load` with the browser API client, follows
 * `redirect()`, shows the 404 page on `notFound()`, swaps the outlet, writes the head and
 * scrolls: to the top, or to the saved position on back and forward.
 */
export async function startClient(opts: SolidStartOptions): Promise<StartedClient> {
  const c = await prepareClient(opts);
  const { doc, win, payload } = c;
  const [view, setView] = createSignal<PageView<SolidPage>>(c.view, { equals: false });
  let router: RouterHandle | undefined;
  let routers = 0;
  let seq = 0;

  const go = async (url: URL, mode: 'push' | 'replace' | 'none', hops = 0): Promise<void> => {
    const ticket = ++seq;
    if (mode === 'push') memory.leave();
    let outcome: LoadOutcome<SolidPage>;
    try {
      outcome = await loadView(c.source, url);
    } catch (cause) {
      // A page module that does not load, for example after a deploy: the document gets the new build.
      console.error(`[launchwright] The page of ${url.pathname} did not load in the browser; loading the document`, cause);
      win.location.assign(url.href);
      return;
    }
    if (ticket !== seq) return;
    if (outcome.kind === 'document') {
      win.location.assign(url.href);
      return;
    }
    if (outcome.kind === 'redirect') {
      const next = new URL(outcome.location, url);
      if (hops >= MAX_REDIRECTS || next.origin !== win.location.origin || !routable(c.source, next)) win.location.assign(next.href);
      else await go(next, mode === 'push' ? 'push' : 'replace', hops + 1);
      return;
    }
    const shown = outcome.view;
    setView(shown);
    if (mode !== 'none') router?.navigate(`${shown.key}${url.hash}`, { replace: mode === 'replace', scroll: false, resolve: false });
    if (shown.head !== undefined) applyHead(doc, shown.head);
    memory.arrive(shown.key, url.hash);
  };

  // Back, forward and a router `<A>` change the location first: the outlet follows it. The tree
  // of a failed hydration can connect too, so only the newest router counts.
  const connect = (handle: RouterHandle): void => {
    const id = ++routers;
    router = handle;
    const key = (): string => `${handle.location.pathname}${handle.location.search}`;
    createEffect(
      on(key, (next) => {
        if (id === routers && next !== view().key) void go(new URL(`${next}${handle.location.hash}`, win.location.origin), 'none');
      }, { defer: true }),
    );
  };
  const tree: Tree = (live, routed) => () =>
    createComponent(SolidApp, { view, root: opts.root, facts: payload.facts, locale: payload.locale, live, miniApp: c.miniApp, ...(routed ? { connect } : {}) });

  const here = new URL(win.location.href);
  let dispose: () => void;
  if (payload.ssr || payload.content === 'fallback') {
    dispose = hydrateTree(c, tree, opts.checkText !== false);
  } else {
    // The server sent no markup (a failed render): load and render in the browser.
    const outcome = await loadView(c.source, here);
    if (outcome.kind === 'redirect') win.location.assign(new URL(outcome.location, here).href);
    setView(outcome.kind === 'view' ? outcome.view : { ...c.view, content: 'error' });
    c.host.textContent = '';
    dispose = render(tree(true, true), c.host);
  }
  markHydrated(win);
  const memory = createScrollMemory(win, view().key);
  if (payload.content === 'fallback') void go(here, 'none');
  const stopLinks = interceptLinks(doc, (url) => {
    if (!routable(c.source, url)) return false;
    void go(url, `${url.pathname}${url.search}` === view().key ? 'replace' : 'push');
    return true;
  });
  const stopNotice = opts.notice === false ? undefined : mountNotice(c);
  const stopStart = c.miniApp === undefined ? undefined : routeMiniAppStart({ win, miniApp: c.miniApp, base: payload.base, navigate: (href) => void go(new URL(href, win.location.href), 'replace') });
  return {
    payload,
    release: c.release,
    ...(c.miniApp === undefined ? {} : { miniApp: c.miniApp }),
    navigate: (href) => go(new URL(href, win.location.href), 'push'),
    dispose() {
      stopLinks();
      stopNotice?.();
      stopStart?.();
      memory.dispose();
      dispose();
    },
  };
}

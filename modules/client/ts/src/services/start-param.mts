// The start parameter of a Mini App launch. The server never sees it (it sits in the URL hash), so
// the client entry routes it after the hydration: the arrival registry of the Mini App gets the
// client router as its host and runs the continuation once per launch.
import { decodeStartParam, type DeepLinkHost } from './deep-links.mts';
import type { MiniApp } from './mini-app.mts';
import { pathBelow } from './router.mts';

/** The `sessionStorage` key of the start parameter that this launch routed. A reload keeps it. */
export const ROUTED_START_PARAM_KEY = 'lw.tg.start-param';

export interface MiniAppRoutingOptions {
  win: Window;
  miniApp: MiniApp;
  /** The mount of the Mini App documents (`payload.base`). A continuation route is a path below it. */
  base: string;
  /** Opens a path of this origin with the client router, in place of the current history entry. */
  navigate(href: string): void;
}

/**
 * True the first time this launch routes `param`. Telegram opens each launch in a new webview, so
 * `sessionStorage` holds one launch. Storage that the browser refuses routes every load.
 */
function firstRouting(win: Window, param: string): boolean {
  try {
    const store = win.sessionStorage;
    if (store.getItem(ROUTED_START_PARAM_KEY) === param) return false;
    store.setItem(ROUTED_START_PARAM_KEY, param);
    return true;
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;
    console.warn('[launchwright] sessionStorage is not available; the start parameter routes on each load', err);
    return true;
  }
}

/**
 * Lends the client router to `miniApp.deepLinks`, then runs the continuation of the start
 * parameter: the router opens its route under the mount, and its action runs after the
 * `initData` exchange. A foreign or broken value does nothing. Call it after the hydration. The
 * answer takes the router back.
 */
export function routeMiniAppStart(opts: MiniAppRoutingOptions): () => void {
  const { win, miniApp, base } = opts;
  const mount = base.replace(/\/+$/, '');
  const host: DeepLinkHost = {
    currentRoute: () => `${pathBelow(base, win.location.pathname)}${win.location.search}`,
    navigate: (route) => opts.navigate(`${mount}${route}`),
    whenSettled: async () => {
      await miniApp.session.start();
    },
  };
  const giveBack = miniApp.deepLinks.installHost(host);
  const param = miniApp.startParam;
  const continuation = decodeStartParam(param);
  if (param !== undefined && continuation !== undefined && firstRouting(win, param)) {
    miniApp.deepLinks.run(continuation).catch((err: unknown) => console.error('[launchwright] The start parameter of the Mini App did not route', err));
  }
  return giveBack;
}

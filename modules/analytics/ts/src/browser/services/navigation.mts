// Page views of a client router. The router of each UI library changes the address through the
// History API, so one watch of `pushState`, `replaceState` and `popstate` serves every router.
import { pageView, redactAddress } from './gtag.mts';
import { host, type State, state } from './state.mts';

/** The wait after a navigation before the view is sent, in milliseconds: the router writes the new title in it. */
export const NAVIGATION_SETTLE_MS = 100;

const NAVIGATED = 'lw:navigation';
const PATCHED = Symbol.for('launchwright.analytics.history');

/** Wraps `pushState` and `replaceState` once per page, so each call fires event `lw:navigation`. */
function patchHistory(): void {
  const h = host();
  if (h[PATCHED] === true || typeof history === 'undefined') return;
  h[PATCHED] = true;
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method];
    history[method] = function patched(this: History, ...args: Parameters<History['pushState']>): void {
      original.apply(this, args);
      window.dispatchEvent(new Event(NAVIGATED));
    };
  }
}

/** Calls `fn` after each change of the address. Gives the function that stops it. */
export function onNavigation(fn: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  patchHistory();
  window.addEventListener(NAVIGATED, fn);
  window.addEventListener('popstate', fn);
  return () => {
    window.removeEventListener(NAVIGATED, fn);
    window.removeEventListener('popstate', fn);
  };
}

/** Sends the view of the current address, unless the last view had the same redacted address. */
function viewNow(s: State): void {
  if (state() !== s) return;
  const address = redactAddress(location.href, s.secret);
  if (address === s.lastView) return;
  s.lastView = address;
  pageView(location.pathname + location.search, document.title || undefined);
}

/**
 * Sends `page_view` for the current screen now and after each client router navigation, with the
 * redacted address and the page title. It never sends one address twice in a row. One watch runs
 * per tracker: a second call adds none. `resetAnalytics` stops it.
 */
export function watchPageViews(opts: { settleMs?: number } = {}): void {
  const s = state();
  if (s === undefined || s.watching || typeof location === 'undefined') return;
  s.watching = true;
  viewNow(s);
  let pending: unknown;
  const stop = onNavigation(() => {
    s.timers.clear(pending);
    pending = s.timers.set(() => viewNow(s), opts.settleMs ?? NAVIGATION_SETTLE_MS);
  });
  s.stops.push(() => {
    stop();
    s.timers.clear(pending);
  });
}

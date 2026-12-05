// The stale-bundle reload of the client and the console.
// A deploy removed the chunks that the open document names. One reload per session loads
// `<path>?b=<ms>`, a URL that no WebView cache holds. A `sessionStorage` flag stops a broken
// deploy from a reload loop. No browser global is read at module load, so Node can import it.

/**
 * How long a new document must run before its reload counts as done and the flag clears. Config
 * `client.staleBundle.settledMs` has the same default.
 */
export const STALE_SETTLED_MS = 15_000;
/** The query key of the reload URL. `arm` removes it from the address bar. */
export const STALE_BUST_KEY = 'b';

// Structural types, not the DOM ones: the ui root export also loads where no DOM lib is in scope.
export interface StaleReloadStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface StaleReloadLocation {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}
export interface StaleReloadHistory {
  readonly state: unknown;
  replaceState(data: unknown, unused: string, url?: string | null): void;
}

/** The parts of the browser window that the reload reads. */
interface StaleReloadPage {
  sessionStorage?: StaleReloadStorage;
  location?: StaleReloadLocation & { replace(url: string): void };
  history?: StaleReloadHistory;
}

export interface StaleReloadTarget {
  addEventListener(type: 'vite:preloadError', listener: () => void): void;
  removeEventListener?(type: 'vite:preloadError', listener: () => void): void;
}

export interface StaleReloadOptions {
  /** The `sessionStorage` key of the flag. */
  key: string;
  /** Default `sessionStorage`. A storage that throws a `DOMException` (blocked site data) counts as empty. */
  storage?: StaleReloadStorage | undefined;
  /** Loads the reload URL. Default `location.replace`, so the stale document leaves no history entry. */
  navigate?: ((url: string) => void) | undefined;
  location?: StaleReloadLocation | undefined;
  history?: StaleReloadHistory | undefined;
  /** Milliseconds since the epoch. Default `Date.now`. */
  now?: (() => number) | undefined;
}

export interface StaleReloadArm {
  /** Default `globalThis`. */
  target?: StaleReloadTarget | undefined;
  settledMs?: number | undefined;
  setTimer?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearTimer?: ((handle: unknown) => void) | undefined;
}

export interface StaleReload {
  /** Loads the reload URL once per session. True while it replaces this document; false when the session spent it. */
  reload(): boolean;
  /** True while a reload is still possible or under way. */
  available(): boolean;
  /** Removes `b` from the address bar, clears the flag after `settledMs` and reloads on `vite:preloadError`. The stop call ends the timer and the listener. */
  arm(opts?: StaleReloadArm): () => void;
}

function queryParts(search: string): string[] {
  return search
    .replace(/^\?/u, '')
    .split('&')
    .filter((part) => part !== '');
}

const isBust = (part: string): boolean => part.split('=')[0] === STALE_BUST_KEY;

/** `pathname + search + b=<now> + hash`, with an earlier `b` removed and the other query keys kept as they are. */
export function staleReloadUrl(at: StaleReloadLocation, now: number): string {
  const query = [...queryParts(at.search).filter((part) => !isBust(part)), `${STALE_BUST_KEY}=${now}`];
  return `${at.pathname}?${query.join('&')}${at.hash}`;
}

function stripBust(at: StaleReloadLocation | undefined, history: StaleReloadHistory | undefined): void {
  if (!at || !history) return;
  const parts = queryParts(at.search);
  if (!parts.some(isBust)) return;
  const query = parts.filter((part) => !isBust(part)).join('&');
  history.replaceState(history.state, '', `${at.pathname}${query ? `?${query}` : ''}${at.hash}`);
}

/** Runs a storage call. Blocked site data throws a `DOMException`; the flag then lives in memory for this document only. */
function guarded<T>(call: () => T, blocked: T): T {
  try {
    return call();
  } catch (err) {
    if (err instanceof DOMException) return blocked;
    throw err;
  }
}

export function createStaleReload(opts: StaleReloadOptions): StaleReload {
  const page = globalThis as unknown as StaleReloadPage;
  const storage = (): StaleReloadStorage | undefined => opts.storage ?? page.sessionStorage;
  const flagged = (): boolean => guarded(() => (storage()?.getItem(opts.key) ?? null) !== null, false);
  const flag = (on: boolean): void =>
    guarded(() => {
      if (on) storage()?.setItem(opts.key, '1');
      else storage()?.removeItem(opts.key);
    }, undefined);
  let reloading = false;
  const self: StaleReload = {
    reload() {
      if (reloading) return true;
      if (flagged()) return false;
      flag(true);
      reloading = true;
      const url = staleReloadUrl(opts.location ?? (page.location as StaleReloadLocation), (opts.now ?? Date.now)());
      (opts.navigate ?? ((to: string) => page.location?.replace(to)))(url);
      return true;
    },
    available: () => reloading || !flagged(),
    arm(arm = {}) {
      stripBust(opts.location ?? page.location, opts.history ?? page.history);
      const target = arm.target ?? (globalThis as unknown as StaleReloadTarget);
      const setTimer = arm.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
      const clearTimer = arm.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
      const timer = setTimer(() => {
        if (!reloading) flag(false);
      }, arm.settledMs ?? STALE_SETTLED_MS);
      // No preventDefault, so Vite still rethrows and the failed import() reaches its caller.
      const listener = (): void => void self.reload();
      target.addEventListener('vite:preloadError', listener);
      return () => {
        clearTimer(timer);
        target.removeEventListener?.('vite:preloadError', listener);
      };
    },
  };
  return self;
}

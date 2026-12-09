// Stale-bundle reload: after a deploy, an open page asks for chunks that are gone. One reload per
// session loads the new document. The flag, the settle timer and the reload URL live in the
// `createStaleReload` core of `@launchwrighthq/ui`, which the console shares.
import { type Clock, systemClock } from '@launchwrighthq/kernel/clock';
import { createStaleReload, STALE_SETTLED_MS, type StaleReloadHistory, type StaleReloadLocation, type StaleReloadStorage } from '@launchwrighthq/ui';

export { STALE_SETTLED_MS };
/** The `sessionStorage` key that records the reload of this session. */
export const STALE_RELOAD_KEY = 'lw.stale-bundle-reload';

/** The browser parts that the reload uses. Tests pass their own. */
export interface StaleBundleEnv {
  addEventListener(type: 'vite:preloadError', listener: () => void): void;
  /** Loads the reload URL `<path>?b=<ms>`. The browser uses `location.replace`. */
  navigate(url: string): void;
  /** Default `globalThis.location`. */
  location?: StaleReloadLocation;
  /** Default `globalThis.history`. Start removes `b` from the address bar through it. */
  history?: StaleReloadHistory;
  /** Default `sessionStorage`. A storage that throws a `DOMException` (a private window) counts as empty. */
  storage?: StaleReloadStorage;
}

export interface StaleBundle {
  /** What a failed dynamic import calls. True while a reload replaces this document; false when the session spent it. */
  recover(): boolean;
  /** True while a reload is still possible or under way: a stale chunk that the reader recovers from. */
  available(): boolean;
}

function browserEnv(): StaleBundleEnv {
  const w = globalThis as unknown as Window;
  return {
    addEventListener: (type, listener) => w.addEventListener(type, listener),
    navigate: (url) => w.location.replace(url),
  };
}

/**
 * Reloads the page once per session on the first stale chunk: a `vite:preloadError` event or a
 * `recover()` call from a failed `import()`. The reload loads `<path>?b=<ms>`, and start removes
 * `b` from the address bar. The flag clears `settledMs` after start (pass `staleSettledMs` of the
 * client settings, config `client.staleBundle.settledMs`; default `STALE_SETTLED_MS`), so a later deploy can
 * reload again. A second failure in the same session does not reload, so a broken deploy cannot loop.
 */
export function reloadOnStaleBundle(opts: { env?: StaleBundleEnv; clock?: Clock; settledMs?: number } = {}): StaleBundle {
  const env = opts.env ?? browserEnv();
  const clock = opts.clock ?? systemClock;
  const core = createStaleReload({
    key: STALE_RELOAD_KEY,
    storage: env.storage,
    navigate: (url) => env.navigate(url),
    location: env.location,
    history: env.history,
    now: () => clock.now(),
  });
  core.arm({ target: env, settledMs: opts.settledMs, setTimer: (fn, ms) => void clock.sleep(ms).then(fn) });
  return { recover: () => core.reload(), available: () => core.available() };
}

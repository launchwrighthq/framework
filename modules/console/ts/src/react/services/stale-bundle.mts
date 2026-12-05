// A deploy landed under an open tab, so the hashed chunks that the old document names are gone.
// One reload fetches the document that names the new chunks. The flag, the settle timer and the
// reload URL live in the `createStaleReload` core of `@launchwrighthq/ui`, which the client shares.
import { createStaleReload, type StaleReloadHistory, type StaleReloadLocation, type StaleReloadStorage } from '@launchwrighthq/ui/react';

/** The wording of Chrome, Firefox and Safari for a lazy chunk that does not load, and of Vite for its CSS. */
const STALE_CHUNK =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Expected a JavaScript(?:-or-Wasm)? module script|Unable to preload CSS/u;

/** True for the error of a lazy chunk that a deploy removed. */
export function isStaleChunk(error: unknown): boolean {
  return error instanceof Error && STALE_CHUNK.test(error.message);
}

export interface StaleBundleOptions {
  /** Default: `window.sessionStorage`. */
  storage?: StaleReloadStorage;
  /** Loads the reload URL `<path>?b=<ms>`. Default: `window.location.replace`. */
  navigate?: (url: string) => void;
  /** Default: `window.location`. */
  location?: StaleReloadLocation;
  /** Default: `window.history`. `arm` removes `b` from the address bar through it. */
  history?: StaleReloadHistory;
  /** Milliseconds since the epoch, the value of `b`. Default `Date.now`. */
  now?: () => number;
  /** Default `lw:console:stale-bundle-reload`. */
  key?: string;
  /** A document that lives this long clears the flag. Default 15 s. */
  settledMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface StaleBundleReload {
  /** Reloads into the new build once per tab. False when this tab already spent its reload. */
  reload(): boolean;
  /** Removes `b` from the address bar, clears the flag after `settledMs` and reloads on the `vite:preloadError` event of `target`. The stop call ends the timer and the listener. */
  arm(target?: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void;
}

export function createStaleBundleReload(opts: StaleBundleOptions = {}): StaleBundleReload {
  const core = createStaleReload({ ...opts, key: opts.key ?? 'lw:console:stale-bundle-reload' });
  return {
    reload: () => core.reload(),
    arm: (target) => core.arm({ target, settledMs: opts.settledMs, setTimer: opts.setTimer, clearTimer: opts.clearTimer }),
  };
}

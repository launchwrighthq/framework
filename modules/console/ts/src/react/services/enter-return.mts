// The page that the enter route opens after a good token: the `next` param of the enter address,
// else the page that the signed-out screen remembered, else `/`. A console without a sign-in
// form remembers the page, because a link from a bot or a mail knows no page to come back to.
import { nextPath } from './sign-in-route.mts';

/** The browser storage key of the remembered page. */
export const RETURN_KEY = 'lw.console.return';
/** How long a remembered page stays good, in milliseconds. */
export const RETURN_MAX_AGE_MS = 15 * 60_000;

/** Where the remembered page lives. The default is `localStorage`, so a link that opens a new tab finds it. */
export type ReturnStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface ReturnOptions {
  /** Null: no storage, so nothing is remembered. */
  store?: ReturnStore | null;
  /** The time in milliseconds since the epoch. Default `Date.now`. */
  now?: () => number;
}

/** `localStorage`, or null when the page has none. A sandboxed frame refuses the read with a `DOMException`. */
export function browserReturnStore(): ReturnStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (err) {
    if (err instanceof DOMException) return null;
    throw err;
  }
}

const storeOf = (opts: ReturnOptions): ReturnStore | null => (opts.store === undefined ? browserReturnStore() : opts.store);

/** Remembers `path` (a path with an optional search) with the time. `/` remembers nothing. */
export function rememberReturn(path: string, opts: ReturnOptions = {}): void {
  const store = storeOf(opts);
  if (store === null || path === '/' || path === '') return;
  store.setItem(RETURN_KEY, `${(opts.now ?? Date.now)()} ${path}`);
}

/** The remembered page, once: the entry is removed. Null when there is none or it is older than `RETURN_MAX_AGE_MS`. */
function takeRemembered(opts: ReturnOptions): string | null {
  const store = storeOf(opts);
  const value = store?.getItem(RETURN_KEY) ?? null;
  if (store === null || value === null) return null;
  store.removeItem(RETURN_KEY);
  const space = value.indexOf(' ');
  const at = Number(value.slice(0, space));
  if (space < 0 || !Number.isFinite(at) || (opts.now ?? Date.now)() - at > RETURN_MAX_AGE_MS) return null;
  return value.slice(space + 1);
}

/**
 * The page to open after the enter route spent a token. `search` is the search of the enter
 * address. Only a path of this console counts: `//host`, `https://host` and the enter path give `/`.
 * The remembered page is spent in each case, so an old one never opens later.
 */
export function returnPath(search: string, enterPath: string, opts: ReturnOptions = {}): string {
  const remembered = takeRemembered(opts);
  if (new URLSearchParams(search).has('next')) return nextPath(search, enterPath);
  return remembered === null ? '/' : nextPath(`?next=${encodeURIComponent(remembered)}`, enterPath);
}

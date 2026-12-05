// The consent store of the page. Every tracker of `analytics/browser` reads it:
// GA4 loads only with `analytics` granted, and the ad pixels only with `ads` granted. The store
// keeps the choice in `localStorage`; a browser that blocks storage keeps it for the page only.

/** A purpose that a reader grants or denies. */
export type ConsentPurpose = 'analytics' | 'ads';

/** `unset` until the reader chooses. A tracker treats `unset` as `denied` unless the defaults grant it. */
export type ConsentValue = 'granted' | 'denied' | 'unset';

export type ConsentState = Record<ConsentPurpose, ConsentValue>;

export interface ConsentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ConsentOptions {
  /** The state before a choice. Default: both `unset`. A region without a consent law can grant both here. */
  defaults?: Partial<ConsentState>;
  /** Default `localStorage` when the page has it. */
  storage?: ConsentStorage | null;
  /** Default `lw.consent`. */
  key?: string;
}

export interface ConsentStore {
  get(): ConsentState;
  /** True when `purpose` is `granted`. */
  allowed(purpose: ConsentPurpose): boolean;
  /** Records a choice and tells every subscriber. A value equal to the stored one tells nobody. */
  set(choice: Partial<Record<ConsentPurpose, 'granted' | 'denied'>>): void;
  /** Forgets the choice: the state goes back to the defaults. */
  reset(): void;
  /** Calls `fn` on each change. Gives the function that stops it. */
  subscribe(fn: (state: ConsentState) => void): () => void;
  /** Runs `fn` once, now when `purpose` is granted, else at the first change that grants it. */
  whenGranted(purpose: ConsentPurpose, fn: () => void): void;
}

const PURPOSES: readonly ConsentPurpose[] = ['analytics', 'ads'];
const VALUES: readonly ConsentValue[] = ['granted', 'denied', 'unset'];

function pageStorage(): ConsentStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (error) {
    // A Telegram WebView or a strict browser throws on the accessor: the choice then lives in the page only.
    if (error instanceof DOMException) return null;
    throw error;
  }
}

/** The stored choice, or an empty one for a value that this code cannot read. */
function readStored(storage: ConsentStorage | null, key: string): Partial<ConsentState> {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(key) ?? null;
  } catch (error) {
    if (error instanceof DOMException) return {};
    throw error;
  }
  if (raw === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
  const out: Partial<ConsentState> = {};
  if (typeof parsed !== 'object' || parsed === null) return out;
  for (const p of PURPOSES) {
    const v = (parsed as Record<string, unknown>)[p];
    if (typeof v === 'string' && (VALUES as readonly string[]).includes(v)) out[p] = v as ConsentValue;
  }
  return out;
}

function writeStored(storage: ConsentStorage | null, key: string, state: Partial<ConsentState> | null): void {
  try {
    if (state === null) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(state));
  } catch (error) {
    // A full or blocked storage keeps the choice for this page only.
    if (!(error instanceof DOMException)) throw error;
  }
}

/** A consent store. One per page: pass it to `initAnalytics` and to `createPixels`. */
export function createConsentStore(opts: ConsentOptions = {}): ConsentStore {
  const key = opts.key ?? 'lw.consent';
  const storage = opts.storage === undefined ? pageStorage() : opts.storage;
  const defaults: ConsentState = { analytics: 'unset', ads: 'unset', ...opts.defaults };
  let chosen = readStored(storage, key);
  const listeners = new Set<(state: ConsentState) => void>();
  const get = (): ConsentState => ({ ...defaults, ...chosen });
  const tell = (): void => {
    const state = get();
    for (const fn of [...listeners]) fn(state);
  };
  const store: ConsentStore = {
    get,
    allowed: (purpose) => get()[purpose] === 'granted',
    set(choice) {
      const before = JSON.stringify(get());
      chosen = { ...chosen, ...choice };
      writeStored(storage, key, chosen);
      if (JSON.stringify(get()) !== before) tell();
    },
    reset() {
      const before = JSON.stringify(get());
      chosen = {};
      writeStored(storage, key, null);
      if (JSON.stringify(get()) !== before) tell();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    whenGranted(purpose, fn) {
      if (store.allowed(purpose)) {
        fn();
        return;
      }
      const stop = store.subscribe((state) => {
        if (state[purpose] !== 'granted') return;
        stop();
        fn();
      });
    },
  };
  return store;
}

/** The Google consent mode signals of a state: `analytics` drives `analytics_storage`, `ads` the three ad signals. */
export function googleConsent(state: ConsentState): Record<'ad_storage' | 'analytics_storage' | 'ad_user_data' | 'ad_personalization', 'granted' | 'denied'> {
  const ads = state.ads === 'granted' ? 'granted' : 'denied';
  return {
    analytics_storage: state.analytics === 'granted' ? 'granted' : 'denied',
    ad_storage: ads,
    ad_user_data: ads,
    ad_personalization: ads,
  };
}

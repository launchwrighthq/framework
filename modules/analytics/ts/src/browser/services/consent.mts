// The consent store of the page. Every tracker of `analytics/browser` reads it:
// GA4 loads only with `analytics` granted, and the ad pixels only with `ads` granted. The store
// keeps the choice in `localStorage`; a browser that blocks storage keeps it for the page only.
// It mirrors the state to cookie `lw_consent`, so the server send of GA4 knows the choice.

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
  /**
   * The mirror cookie `lw_consent`. Default: the page `document`, with `Secure` on an HTTPS page.
   * `false` writes no cookie.
   */
  cookie?: false | { document?: Pick<Document, 'cookie'> | null; secure?: boolean };
}

/** The cookie that the server reads the consent state from. */
export const CONSENT_COOKIE = 'lw_consent';

/** 13 months, in seconds: 395 days. */
const CONSENT_COOKIE_MAX_AGE_S = 395 * 24 * 60 * 60;

const COOKIE_LETTER: Record<ConsentValue, string> = { granted: 'g', denied: 'd', unset: 'u' };

/** The value of `lw_consent`: `a:<g|d|u>,d:<g|d|u>` for analytics and ads. */
export function formatConsentCookie(state: ConsentState): string {
  return `a:${COOKIE_LETTER[state.analytics]},d:${COOKIE_LETTER[state.ads]}`;
}

type CookieTarget = { doc: Pick<Document, 'cookie'>; secure: boolean } | null;

function cookieTarget(opt: ConsentOptions['cookie']): CookieTarget {
  if (opt === false) return null;
  const doc = opt?.document === undefined ? (typeof document === 'undefined' ? null : document) : opt.document;
  if (doc === null) return null;
  const secure = opt?.secure ?? (typeof location !== 'undefined' && location.protocol === 'https:');
  return { doc, secure };
}

/** Writes the state to `lw_consent`, or deletes the cookie for `null`. */
function writeCookie(target: CookieTarget, state: ConsentState | null): void {
  if (target === null) return;
  const value = state === null ? '' : formatConsentCookie(state);
  const age = state === null ? 0 : CONSENT_COOKIE_MAX_AGE_S;
  target.doc.cookie = `${CONSENT_COOKIE}=${value}; Path=/; Max-Age=${age}; SameSite=Lax${target.secure ? '; Secure' : ''}`;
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
  const cookie = cookieTarget(opts.cookie);
  let chosen = readStored(storage, key);
  const listeners = new Set<(state: ConsentState) => void>();
  const get = (): ConsentState => ({ ...defaults, ...chosen });
  // A choice from an earlier page refreshes the cookie, so a choice made before the mirror existed reaches the server.
  if (Object.keys(chosen).length > 0) writeCookie(cookie, get());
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
      writeCookie(cookie, get());
      if (JSON.stringify(get()) !== before) tell();
    },
    reset() {
      const before = JSON.stringify(get());
      chosen = {};
      writeStored(storage, key, null);
      // No cookie: the server applies `analytics.ga4.consentDefault`.
      writeCookie(cookie, null);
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

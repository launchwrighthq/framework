// GA4 in the page. The
// tag loads only after the consent store grants `analytics`; before that, calls wait in
// `dataLayer` with the consent mode signals set to denied. A tracker never throws into the app:
// a blocked script or a broken `gtag` goes to `onError`, and the page goes on.
import { type ConsentStore, googleConsent } from './consent.mts';

export const GTAG_SRC = 'https://www.googletagmanager.com/gtag/js';

/** Query keys that carry a credential in a sign-in or reply link. gtag sends the page address with every hit. */
export const SECRET_PARAMS: readonly string[] = ['t', 'token', 'code'];

/** Where this launch came from, in GA4 names. An empty part is left out. */
export interface AnalyticsCampaign {
  source?: string;
  medium?: string;
  name?: string;
}

export interface AnalyticsOptions {
  /** The GA4 data stream, for example `G-ABC123`. An empty id turns the tracker off. */
  measurementId: string;
  consent: ConsentStore;
  campaign?: AnalyticsCampaign;
  debug?: boolean;
  /** Query keys to redact besides `SECRET_PARAMS`. */
  secretParams?: readonly string[];
  /** Gets each error of a `gtag` call. Default: `console.warn` with the command name. */
  onError?: (error: unknown, command: string) => void;
  /** The time in milliseconds since the epoch, for `gtag('js')`. Default: `Date.now`. */
  now?: () => number;
  /** Where the remembered user id lives. Default `localStorage` when the page has it. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

type Gtag = (...args: unknown[]) => void;

interface State {
  opts: AnalyticsOptions;
  secret: readonly string[];
  stop: () => void;
}

const SLOT = Symbol.for('launchwright.analytics.gtag');
const USER_KEY = 'lw.analytics.userId';

function host(): Record<string | symbol, unknown> {
  return globalThis as unknown as Record<string | symbol, unknown>;
}

const state = (): State | undefined => host()[SLOT] as State | undefined;

function storageOf(opts: AnalyticsOptions): AnalyticsOptions['storage'] {
  if (opts.storage !== undefined) return opts.storage;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

function report(s: State, error: unknown, command: string): void {
  if (s.opts.onError) s.opts.onError(error, command);
  else console.warn(`analytics: gtag ${command} failed`, error);
}

/** Calls `gtag`, or does nothing without a configured tracker. A throw goes to `onError`. */
function send(command: string, ...args: unknown[]): void {
  const s = state();
  const fn = host().gtag;
  if (s === undefined || typeof fn !== 'function') return;
  try {
    (fn as Gtag)(command, ...args);
  } catch (error) {
    report(s, error, command);
  }
}

function remembered(s: State): string | null {
  try {
    return storageOf(s.opts)?.getItem(USER_KEY) ?? null;
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

/**
 * The address with each credential query value replaced by `redacted`, and no fragment: a Mini App
 * carries its signed launch data there. A relative address stays relative.
 */
export function redactAddress(address: string, secret: readonly string[] = SECRET_PARAMS): string {
  const url = new URL(address, 'https://redact.invalid');
  for (const key of secret) if (url.searchParams.has(key)) url.searchParams.set(key, 'redacted');
  url.hash = '';
  return url.origin === 'https://redact.invalid' ? url.pathname + url.search : url.href;
}

function campaignParams(c: AnalyticsCampaign | undefined): Record<string, string> {
  return {
    ...(c?.source ? { campaign_source: c.source } : {}),
    ...(c?.medium ? { campaign_medium: c.medium } : {}),
    ...(c?.name ? { campaign_name: c.name } : {}),
  };
}

/**
 * Configures GA4 once per page: the `dataLayer` queue and the `gtag` shim, the consent mode
 * defaults from the store, `config` with `send_page_view: false` (the app sends each view), and
 * the remembered user id. The script tag goes into the page when `analytics` is granted. A later
 * consent change sends `consent update`. A second call does nothing.
 */
export function initAnalytics(opts: AnalyticsOptions): void {
  if (!opts.measurementId || state() !== undefined) return;
  const h = host();
  const layer = (h.dataLayer ??= []) as unknown[];
  // gtag.js reads the Arguments object, so the shim is a function that pushes `arguments`.
  if (typeof h.gtag !== 'function') {
    h.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      layer.push(arguments);
    };
  }
  const s: State = { opts, secret: [...SECRET_PARAMS, ...(opts.secretParams ?? [])], stop: () => undefined };
  h[SLOT] = s;
  send('consent', 'default', googleConsent(opts.consent.get()));
  send('js', new Date((opts.now ?? Date.now)()));
  const here = typeof location === 'undefined' ? null : redactAddress(location.href, s.secret);
  send('config', opts.measurementId, { send_page_view: false, ...(here ? { page_location: here } : {}), debug_mode: opts.debug === true, ...campaignParams(opts.campaign) });
  const user = remembered(s);
  if (user) send('set', { user_id: user });
  s.stop = opts.consent.subscribe((next) => send('consent', 'update', googleConsent(next)));
  opts.consent.whenGranted('analytics', () => {
    if (state() !== s || typeof document === 'undefined') return;
    const script = document.createElement('script');
    script.async = true;
    script.src = `${GTAG_SRC}?id=${encodeURIComponent(opts.measurementId)}`;
    script.addEventListener('error', () => report(s, new Error(`failed to load ${GTAG_SRC}`), 'load'));
    document.head.appendChild(script);
  });
}

/** The configured stream, or '' without one. */
export function measurementId(): string {
  return state()?.opts.measurementId ?? '';
}

function sendEvent(name: string, params: Record<string, unknown>): void {
  // With no `send_to`, gtag sends an event to every `config` on the page, a partner tag too.
  send('event', name, { ...params, send_to: measurementId() });
}

/** One screen. `path` is the client route. The redacted address and the title stay set for later hits. */
export function pageView(path: string, title?: string): void {
  const s = state();
  if (s === undefined) return;
  const here = typeof location === 'undefined' ? null : redactAddress(location.href, s.secret);
  const page = { ...(here ? { page_location: here } : {}), ...(title ? { page_title: title } : {}) };
  if (Object.keys(page).length > 0) send('set', page);
  sendEvent('page_view', { page_path: redactAddress(path, s.secret), ...page });
}

/** One named event. Use a GA4 name where one fits, so the reports know it. */
export function track(event: string, params: Record<string, string | number | boolean> = {}): void {
  sendEvent(event, params);
}

/** The app's own opaque user id, also kept for the next launch. Never a provider id such as a Telegram id. */
export function setAnalyticsUser(userId: string): void {
  const s = state();
  if (!userId || s === undefined) return;
  send('set', { user_id: userId });
  try {
    storageOf(s.opts)?.setItem(USER_KEY, userId);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  }
}

/** Forgets the user of this device, at sign-out. */
export function forgetAnalyticsUser(): void {
  const s = state();
  if (s === undefined) return;
  try {
    storageOf(s.opts)?.removeItem(USER_KEY);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  }
}

/** Forgets the configuration, as a new page would. The next `initAnalytics` configures again. */
export function resetAnalytics(): void {
  state()?.stop();
  host()[SLOT] = undefined;
}

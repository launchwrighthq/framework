// GA4 in the page. `initAnalytics` installs the `dataLayer` queue, the consent mode defaults and
// one `config` call per tag at once; the tag script loads at the start that `start` picks, by the
// loader of the surface. A tracker never throws into the app in production: a blocked script, a
// broken `gtag` or an event that the catalogue refuses goes to `onError`. In development a
// refused event throws, so the mistake shows at the call.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { checkGa4Params, type Ga4Event, type Ga4Params, ga4Registry } from '../../ga4/services/catalogue.mts';
import { postEvent } from './collect.mts';
import { googleConsent } from './consent.mts';
import { GTAG_SRC, loadTag } from './loader.mts';
import { resetRelease, scheduleStart } from './start.mts';
import { type AnalyticsCampaign, type AnalyticsOptions, type AnalyticsTag, browserTimers, host, report, setState, type State, state, viteDev } from './state.mts';
import { loadVitals } from './vitals.mts';

export { GTAG_SRC };
export type { AnalyticsCampaign, AnalyticsOptions };

/** Query keys that carry a credential in a sign-in or reply link. gtag sends the page address with every hit. */
export const SECRET_PARAMS: readonly string[] = ['t', 'token', 'code'];

type Gtag = (...args: unknown[]) => void;

const USER_KEY = 'lw.analytics.userId';

function storageOf(opts: AnalyticsOptions): AnalyticsOptions['storage'] {
  if (opts.storage !== undefined) return opts.storage;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

/** Calls `gtag`, or does nothing without a configured gtag tracker. A throw goes to `onError`. */
function send(command: string, ...args: unknown[]): void {
  const s = state();
  const fn = host().gtag;
  if (s === undefined || s.transport !== 'gtag' || s.loader === 'off' || typeof fn !== 'function') return;
  try {
    (fn as Gtag)(command, ...args);
  } catch (error) {
    report(s, error, command);
  }
}

/** Keeps the user id in storage only with an analytics grant: it writes the id with one and removes it without. */
function syncStoredUser(s: State): void {
  try {
    const storage = storageOf(s.opts);
    if (!s.opts.consent.allowed('analytics')) storage?.removeItem(USER_KEY);
    else if (s.user) storage?.setItem(USER_KEY, s.user);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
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
 * carries its signed launch data there. A relative address stays relative. An address that `URL`
 * cannot parse throws `analytics.ga4.invalid` with field `page_location`.
 */
export function redactAddress(address: string, secret: readonly string[] = SECRET_PARAMS): string {
  if (!URL.canParse(address, 'https://redact.invalid')) {
    throw new LaunchwrightError('analytics.ga4.invalid', 'GA4 page_location: the address is not a URL', { context: { field: 'page_location' } });
  }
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

function tagsOf(opts: AnalyticsOptions): AnalyticsTag[] {
  if (opts.tags !== undefined) return [...opts.tags];
  return opts.measurementId ? [{ measurementId: opts.measurementId }] : [];
}

function here(s: State): string | null {
  return typeof location === 'undefined' ? null : redactAddress(location.href, s.secret);
}

function installQueue(): void {
  const h = host();
  const layer = (h.dataLayer ??= []) as unknown[];
  // gtag.js reads the Arguments object, so the shim is a function that pushes `arguments`.
  if (typeof h.gtag !== 'function') {
    h.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      layer.push(arguments);
    };
  }
}

/** The consent defaults, one `config` call per tag, the remembered user and the consent updates. */
function configure(s: State): void {
  send('consent', 'default', googleConsent(s.opts.consent.get()));
  send('js', new Date((s.opts.now ?? Date.now)()));
  const page = here(s);
  for (const tag of s.tags) {
    if (tag.kind === 'ads') {
      send('config', tag.measurementId);
      continue;
    }
    send('config', tag.measurementId, {
      send_page_view: false,
      ...(page ? { page_location: page } : {}),
      debug_mode: s.opts.debug === true,
      ...campaignParams({ ...tag.campaign, ...s.opts.campaign }),
      ...(s.opts.serverContainerUrl ? { server_container_url: s.opts.serverContainerUrl } : {}),
    });
  }
  const user = remembered(s);
  if (user) send('set', { user_id: user });
  s.stops.push(s.opts.consent.subscribe((next) => send('consent', 'update', googleConsent(next))));
}

/**
 * Configures GA4 once per page. The `gtag` transport installs the `dataLayer` queue and the shim,
 * the consent mode defaults, one `config` call per tag with `send_page_view: false` (the app
 * sends each view) and the remembered user id, at once. The tag script loads at the start: by
 * default when `analytics` is granted, on the main thread. The `server` transport loads no Google
 * script. A second call does nothing.
 */
export function initAnalytics(opts: AnalyticsOptions): void {
  if (state() !== undefined) return;
  const transport = opts.transport ?? (opts.mode === 'server' ? 'server' : 'gtag');
  const tags = tagsOf(opts);
  if (transport === 'gtag' && tags.length === 0) return;
  const s: State = {
    opts,
    tags,
    secret: [...SECRET_PARAMS, ...(opts.secretParams ?? [])],
    loader: opts.loader ?? 'main',
    transport,
    dev: opts.dev ?? viteDev(),
    timers: opts.timers ?? browserTimers,
    stops: [],
    watching: false,
  };
  setState(s);
  s.stops.push(opts.consent.subscribe(() => syncStoredUser(s)));
  if (transport === 'gtag' && s.loader === 'off') {
    if (s.dev) report(s, new LaunchwrightError('analytics.ga4.off', 'The GA4 loader of this surface is "off", so every analytics call is a no-op.', { context: { tags: tags.map((t) => t.measurementId) } }), 'init');
    return;
  }
  if (transport === 'gtag') {
    installQueue();
    configure(s);
  }
  scheduleStart(s, () => {
    if (transport === 'gtag') loadTag(s);
    if (opts.vitals === true) loadVitals(s, (params) => emit(s, 'web_vitals', params, { own: true }));
  });
}

/** The first configured stream, or '' without one. */
export function measurementId(): string {
  return state()?.tags[0]?.measurementId ?? '';
}

/** The ids of the GA4 tags of the page that take `name`: one id, a list, or undefined for none. */
function sendTo(s: State, name: string): string | string[] | undefined {
  const ids = s.tags.filter((t) => (t.kind ?? 'ga4') === 'ga4' && (t.events === undefined || t.events.includes(name))).map((t) => t.measurementId);
  if (ids.length === 0) return undefined;
  return ids.length === 1 ? ids[0] : ids;
}

/**
 * The params of a send, checked against the catalogue and the `via` of the event. A refusal
 * throws in development, and goes to `onError` in production. `own` marks an event that the
 * tracker sends by itself: strict mode does not need a definition of it.
 */
function checked(s: State, event: string | Ga4Event, params: Record<string, unknown>, own: boolean): Record<string, unknown> | undefined {
  const name = typeof event === 'string' ? event : event.name;
  try {
    const via = s.opts.events?.[name]?.via ?? (typeof event === 'string' ? ga4Registry.get(name)?.via : event.via);
    if (s.transport === 'gtag' && via === 'server') {
      throw new LaunchwrightError('analytics.ga4.via', `GA4 event "${name}" goes through the server (via "server"). Send it with GA4.send on the server, or set its via to "client".`, { context: { name } });
    }
    return checkGa4Params(event, params, { strict: !own && s.opts.strict === true });
  } catch (error) {
    if (s.dev || !(error instanceof LaunchwrightError)) throw error;
    report(s, error, 'event');
    return undefined;
  }
}

/** Sends one event through the transport of the tracker. `extra` goes to gtag only, after the check. */
function emit(s: State, event: string | Ga4Event, params: Record<string, unknown>, o: { own?: boolean; extra?: Record<string, unknown> }): void {
  if (state() !== s || (s.transport === 'gtag' && s.loader === 'off')) return;
  const out = checked(s, event, params, o.own === true);
  if (out === undefined) return;
  const name = typeof event === 'string' ? event : event.name;
  if (s.transport === 'server') {
    postEvent(s, name, out, s.user ?? remembered(s));
    return;
  }
  // With no `send_to`, gtag sends an event to every `config` on the page, a partner tag too.
  const to = sendTo(s, name);
  if (to !== undefined) send('event', name, { ...out, ...o.extra, send_to: to });
}

/** One screen. `path` is the client route. The redacted address and the title stay set for later hits. */
export function pageView(path: string, title?: string): void {
  const s = state();
  if (s === undefined) return;
  let pagePath: string;
  try {
    pagePath = redactAddress(path, s.secret);
  } catch (error) {
    if (!(error instanceof LaunchwrightError)) throw error;
    report(s, error, 'page_view');
    return;
  }
  const address = here(s);
  const page = { ...(address ? { page_location: address } : {}), ...(title ? { page_title: title } : {}) };
  if (Object.keys(page).length > 0) send('set', page);
  emit(s, 'page_view', page, { own: true, extra: { page_path: pagePath } });
}

/**
 * One named event. Use a GA4 name where one fits, so the reports know it. A registered definition
 * checks the params; an event with `via: 'server'` is refused in the browser.
 */
export function track<E extends Ga4Event>(event: E, params: Ga4Params<E>): void;
export function track(event: string, params?: Record<string, unknown>): void;
export function track(event: string | Ga4Event, params: object = {}): void {
  const s = state();
  if (s !== undefined) emit(s, event, params as Record<string, unknown>, {});
}

/**
 * The app's own opaque user id. Never a provider id such as a Telegram id. With an analytics grant
 * it is also kept in storage for the next launch. Before the grant it stays in memory, and a later
 * grant writes it.
 */
export function setAnalyticsUser(userId: string): void {
  const s = state();
  if (!userId || s === undefined) return;
  s.user = userId;
  send('set', { user_id: userId });
  syncStoredUser(s);
}

/** Forgets the user of this device, at sign-out. */
export function forgetAnalyticsUser(): void {
  const s = state();
  if (s === undefined) return;
  s.user = null;
  send('set', { user_id: null });
  try {
    storageOf(s.opts)?.removeItem(USER_KEY);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  }
}

/** Forgets the configuration and the start signal, as a new page would. The next `initAnalytics` configures again. */
export function resetAnalytics(): void {
  for (const stop of state()?.stops ?? []) stop();
  setState(undefined);
  resetRelease();
}

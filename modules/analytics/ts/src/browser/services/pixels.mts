// The browser ad pixels: Meta, TikTok and a Google Ads tag. One conversion has one `eventId`: every browser pixel gets it,
// and the server sends the same id through `AD_PIXELS`, so each network counts the conversion once.
// The scripts load only after the consent store grants `ads`.
import { type ConsentStore, googleConsent } from './consent.mts';

export const META_PIXEL_SRC = 'https://connect.facebook.net/en_US/fbevents.js';
export const TIKTOK_PIXEL_SRC = 'https://analytics.tiktok.com/i18n/pixel/events.js';
export const GOOGLE_TAG_SRC = 'https://www.googletagmanager.com/gtag/js';
/** The data layer of the ads tag. The GA4 tracker owns `dataLayer`, so the two never share a `config`. */
export const GOOGLE_ADS_LAYER = 'lwAdsLayer';

/** One conversion. `eventId` is the dedupe key that the server event carries too. */
export interface PixelConversion {
  eventId: string;
  /** The network name, for example `Purchase` (Meta), `CompletePayment` (TikTok). `names` maps it per network. */
  name: string;
  value?: number;
  currency?: string;
  contentIds?: string[];
}

export interface PixelsOptions {
  consent: ConsentStore;
  /** Meta pixel ids. Each event goes to each id with `trackSingle`, never to every pixel on the page. */
  meta?: readonly string[];
  /** TikTok pixel codes. Each event goes through `ttq.instance(code)`. */
  tiktok?: readonly string[];
  /** Google Ads conversion targets, for example `AW-123/abc`. The first id loads the tag. */
  google?: readonly string[];
  /** The event name per network, when it differs from `name`. */
  names?: Partial<Record<'meta' | 'tiktok' | 'google', Record<string, string>>>;
  /** Fired event ids are kept here across reloads. Default `sessionStorage` when the page has it. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** The time in milliseconds since the epoch, for `gtag('js')`. Default: `Date.now`. */
  now?: () => number;
  /** Gets a script that failed to load. Default: `console.warn`. */
  onError?: (error: Error) => void;
}

export interface Pixels {
  /** Fires the conversion on every configured pixel once, now or when `ads` is granted. Gives its `eventId`. */
  conversion(event: PixelConversion): string;
  /** The ids fired so far on this page and the earlier pages of the session. */
  fired(): string[];
}

type Fn = (...args: unknown[]) => void;
type Host = Record<string, unknown>;

const FIRED_KEY = 'lw.pixels.fired';
const KEEP = 200;

/** A new dedupe key for one conversion. Pass it to the server event too. */
export function newEventId(): string {
  return crypto.randomUUID();
}

function addScript(src: string, onError: (e: Error) => void): void {
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  script.addEventListener('error', () => onError(new Error(`failed to load ${src}`)));
  document.head.appendChild(script);
}

/** Meta's bootstrap as code: a stub that queues each call until `fbevents.js` takes over. */
function metaFbq(onError: (e: Error) => void): Fn {
  const h = globalThis as unknown as Host;
  if (typeof h.fbq !== 'function') {
    const stub = function (...args: unknown[]): void {
      const call = (stub as unknown as { callMethod?: Fn }).callMethod;
      if (call) call(...args);
      else (stub as unknown as { queue: unknown[][] }).queue.push(args);
    } as Fn & Record<string, unknown>;
    Object.assign(stub, { queue: [], push: stub, loaded: true, version: '2.0', disablePushState: true });
    h.fbq = stub;
    h._fbq ??= stub;
    addScript(META_PIXEL_SRC, onError);
  }
  return (...args) => (h.fbq as Fn)(...args);
}

const TTQ_METHODS = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent'];

interface Ttq {
  load(code: string): void;
  instance(code: string): { track: Fn; page: Fn };
  grantConsent(): void;
  revokeConsent(): void;
}

/** TikTok's bootstrap as code: `ttq` and each instance queue calls until `events.js` lands. */
function tiktokTtq(onError: (e: Error) => void): Ttq {
  const h = globalThis as unknown as Host;
  if (h.ttq === undefined) {
    const ttq = [] as unknown as unknown[][] & Record<string, unknown>;
    const defer = (target: unknown[][] & Record<string, unknown>, method: string) => {
      target[method] = (...args: unknown[]) => target.push([method, ...args]);
    };
    for (const m of TTQ_METHODS) defer(ttq, m);
    const instances: Record<string, unknown[][] & Record<string, unknown>> = {};
    ttq._i = instances;
    ttq.instance = (code: string) => {
      const q = instances[code] ?? ([] as unknown as unknown[][] & Record<string, unknown>);
      for (const m of TTQ_METHODS) defer(q, m);
      instances[code] = q;
      return q;
    };
    ttq.load = (code: string) => {
      instances[code] ??= [] as unknown as unknown[][] & Record<string, unknown>;
      addScript(`${TIKTOK_PIXEL_SRC}?sdkid=${encodeURIComponent(code)}&lib=ttq`, onError);
    };
    h.TiktokAnalyticsObject = 'ttq';
    h.ttq = ttq;
  }
  // `events.js` replaces the stub, so each call reads `ttq` again.
  const live = (): Ttq => h.ttq as unknown as Ttq;
  return {
    load: (code) => live().load(code),
    instance: (code) => live().instance(code),
    grantConsent: () => live().grantConsent(),
    revokeConsent: () => live().revokeConsent(),
  };
}

/** A second gtag on its own data layer for the ads tag. The caller sets the consent signals from the store. */
function googleAdsTag(firstId: string, now: () => number, onError: (e: Error) => void): Fn {
  const h = globalThis as unknown as Host;
  const layer = (h[GOOGLE_ADS_LAYER] ??= []) as unknown[];
  const gtag: Fn = function () {
    // eslint-disable-next-line prefer-rest-params
    layer.push(arguments);
  };
  gtag('js', new Date(now()));
  addScript(`${GOOGLE_TAG_SRC}?id=${encodeURIComponent(firstId)}&l=${GOOGLE_ADS_LAYER}`, onError);
  return gtag;
}

function sessionStore(opts: PixelsOptions): PixelsOptions['storage'] {
  if (opts.storage !== undefined) return opts.storage;
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch (error) {
    if (error instanceof DOMException) return null;
    throw error;
  }
}

function readFired(storage: PixelsOptions['storage']): string[] {
  try {
    const raw = storage?.getItem(FIRED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch (error) {
    // A value this code cannot read counts as never written.
    if (error instanceof SyntaxError || error instanceof DOMException) return [];
    throw error;
  }
}

/** The ad pixels of the page. Nothing loads until a conversion arrives and `ads` is granted. */
export function createPixels(opts: PixelsOptions): Pixels {
  const onError = opts.onError ?? ((e: Error) => console.warn('analytics: pixel', e.message));
  const storage = sessionStore(opts);
  const fired = new Set(readFired(storage));
  const pending: PixelConversion[] = [];
  let fbq: Fn | undefined;
  let ttq: Ttq | undefined;
  let gtag: Fn | undefined;
  let waiting = false;
  const nameFor = (net: 'meta' | 'tiktok' | 'google', name: string) => opts.names?.[net]?.[name] ?? name;

  // A script loads only while `ads` is granted. Each pixel still gets the consent state of the store
  // first, and every later change, so a revoke stops the ad cookies of a pixel that already loaded.
  const start = (): void => {
    if (!opts.consent.allowed('ads')) return;
    if ((opts.meta?.length ?? 0) > 0 && fbq === undefined) {
      fbq = metaFbq(onError);
      fbq('consent', 'grant');
      for (const id of opts.meta ?? []) {
        fbq('set', 'autoConfig', false, id);
        fbq('init', id);
      }
    }
    if ((opts.tiktok?.length ?? 0) > 0 && ttq === undefined) {
      ttq = tiktokTtq(onError);
      ttq.grantConsent();
      for (const code of opts.tiktok ?? []) ttq.load(code);
    }
    const firstAds = opts.google?.[0];
    if (firstAds !== undefined && gtag === undefined) {
      gtag = googleAdsTag(firstAds.split('/')[0] as string, opts.now ?? Date.now, onError);
      gtag('consent', 'default', googleConsent(opts.consent.get()));
      for (const id of new Set((opts.google ?? []).map((t) => t.split('/')[0] as string))) gtag('config', id);
    }
  };

  opts.consent.subscribe((state) => {
    const ads = state.ads === 'granted';
    fbq?.('consent', ads ? 'grant' : 'revoke');
    if (ttq !== undefined) {
      if (ads) ttq.grantConsent();
      else ttq.revokeConsent();
    }
    gtag?.('consent', 'update', googleConsent(state));
  });

  const fire = (e: PixelConversion): void => {
    const money = { ...(e.value === undefined ? {} : { value: e.value }), ...(e.currency === undefined ? {} : { currency: e.currency }) };
    for (const id of opts.meta ?? []) fbq?.('trackSingle', id, nameFor('meta', e.name), { ...money, ...(e.contentIds ? { content_ids: e.contentIds } : {}) }, { eventID: e.eventId });
    for (const code of opts.tiktok ?? []) {
      const contents = e.contentIds ? { content_type: 'product', contents: e.contentIds.map((id) => ({ content_id: id })) } : {};
      ttq?.instance(code).track(nameFor('tiktok', e.name), { ...money, ...contents }, { event_id: e.eventId });
    }
    for (const sendTo of opts.google ?? []) gtag?.('event', nameFor('google', 'conversion'), { send_to: sendTo, transaction_id: e.eventId, ...money });
  };

  const flush = (): void => {
    start();
    for (const e of pending.splice(0)) fire(e);
  };

  return {
    conversion(event) {
      if (fired.has(event.eventId)) return event.eventId;
      fired.add(event.eventId);
      try {
        storage?.setItem(FIRED_KEY, JSON.stringify([...fired].slice(-KEEP)));
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;
      }
      pending.push(event);
      if (opts.consent.allowed('ads')) flush();
      else if (!waiting) {
        waiting = true;
        opts.consent.whenGranted('ads', () => {
          waiting = false;
          flush();
        });
      }
      return event.eventId;
    },
    fired: () => [...fired],
  };
}

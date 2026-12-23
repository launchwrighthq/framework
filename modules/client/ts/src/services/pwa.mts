// The PWA: the web app manifest from the brand of a tenant, the PWA platform, Web Push
// subscribe, and the session carry-over token that moves a browser session into the installed
// app.
import { errorCode, LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { CLAIM_PARAM } from '../config.mts';
import { createClientFetch, type FetchFn, responseError } from './fetch.mts';
import { type Platform, webPlatform } from './platform.mts';

export interface ManifestIcon {
  src: string;
  /** For example `192x192`. */
  sizes: string;
  type?: string;
  purpose?: string;
}

/**
 * The brand fields of a manifest. A `Brand` of `@launchwrighthq/brand` (`brand.json`) has this
 * shape, so a tenant brand goes in as it is.
 */
export interface ManifestBrand {
  name: string;
  title?: string | undefined;
  manifest?: {
    shortName?: string | undefined;
    description?: string | undefined;
    display?: 'standalone' | 'fullscreen' | 'minimal-ui' | 'browser' | undefined;
    startUrl?: string | undefined;
    backgroundColor?: string | undefined;
    themeColor?: string | undefined;
  };
}

export interface ManifestOptions {
  /** The icon URLs from the brand build. The manifest needs a 192x192 and a 512x512 icon. */
  icons: readonly ManifestIcon[];
  lang?: string;
  dir?: 'ltr' | 'rtl' | 'auto';
  scope?: string;
  /** The app id. Default: the start URL without the claim token, so the id stays stable. */
  id?: string;
  /** A session carry-over token for `start_url`. Serve such a manifest with `Cache-Control: no-store`. */
  claim?: { token: string; param?: string };
  categories?: readonly string[];
  screenshots?: readonly ManifestIcon[];
}

/** A web app manifest. */
export interface WebAppManifest {
  id: string;
  name: string;
  short_name: string;
  description?: string;
  start_url: string;
  scope: string;
  display: string;
  background_color?: string;
  theme_color?: string;
  lang?: string;
  dir?: string;
  icons: ManifestIcon[];
  categories?: string[];
  screenshots?: ManifestIcon[];
}

/** `url` with the claim token in query parameter `param`. */
export function withClaim(url: string, token: string, param = CLAIM_PARAM): string {
  const [path, hash] = url.split('#', 2) as [string, string | undefined];
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}${encodeURIComponent(param)}=${encodeURIComponent(token)}${hash === undefined ? '' : `#${hash}`}`;
}

/**
 * The manifest of a brand. Throws `client.manifest.icons` when the icons have no 192x192 or no
 * 512x512 entry, because a browser then does not offer the install.
 */
export function buildManifest(brand: ManifestBrand, opts: ManifestOptions): WebAppManifest {
  const sizes = new Set(opts.icons.flatMap((i) => i.sizes.split(/\s+/)));
  const missing = ['192x192', '512x512'].filter((s) => !sizes.has(s));
  if (missing.length > 0) {
    throw new LaunchwrightError('client.manifest.icons', `The manifest icons need the sizes ${missing.join(' and ')}`, { context: { missing } });
  }
  const m = brand.manifest ?? {};
  const start = m.startUrl ?? '/';
  const name = brand.title ?? brand.name;
  return {
    id: opts.id ?? start,
    name,
    short_name: m.shortName ?? brand.name,
    ...(m.description !== undefined ? { description: m.description } : {}),
    start_url: opts.claim === undefined ? start : withClaim(start, opts.claim.token, opts.claim.param),
    scope: opts.scope ?? '/',
    display: m.display ?? 'standalone',
    ...(m.backgroundColor !== undefined ? { background_color: m.backgroundColor } : {}),
    ...(m.themeColor !== undefined ? { theme_color: m.themeColor } : {}),
    ...(opts.lang !== undefined ? { lang: opts.lang } : {}),
    ...(opts.dir !== undefined ? { dir: opts.dir } : {}),
    icons: [...opts.icons],
    ...(opts.categories !== undefined ? { categories: [...opts.categories] } : {}),
    ...(opts.screenshots !== undefined ? { screenshots: [...opts.screenshots] } : {}),
  };
}

/** The manifest response. A manifest with a claim token is `no-store`, so no cache keeps the token. */
export function manifestResponse(manifest: WebAppManifest): Response {
  const claimed = manifest.start_url !== manifest.id;
  return new Response(JSON.stringify(manifest), {
    headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': claimed ? 'no-store' : 'public, max-age=3600' },
  });
}

/** The installed PWA: a browser platform with the name and the surface `pwa`. */
export const pwaPlatform: Platform = Object.freeze({ ...webPlatform, name: 'pwa', surface: 'pwa' });

interface ClaimWindow {
  location: { href: string };
  history: { replaceState(data: unknown, unused: string, url?: string): void; state: unknown };
}

/**
 * Takes the carry-over token from the address of the first launch of the installed app, and
 * removes it from the address bar (`history.replaceState`), so a shared link does not carry it.
 */
export function takeSessionClaim(opts: { param?: string; window?: ClaimWindow } = {}): string | undefined {
  const win = opts.window ?? (typeof window === 'undefined' ? undefined : (window as unknown as ClaimWindow));
  if (win === undefined) return undefined;
  const url = new URL(win.location.href);
  const param = opts.param ?? CLAIM_PARAM;
  const token = url.searchParams.get(param);
  if (token === null || token === '') return undefined;
  url.searchParams.delete(param);
  win.history.replaceState(win.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return token;
}

/**
 * Spends a carry-over token: `POST {path}` with `{ token }`. The route sets the session cookie.
 * Gives `claimed: false` for a refused token (spent, expired or unknown). A network failure or a
 * 5xx answer throws `ClientApiError`.
 */
export async function claimSession(token: string, opts: { path: string; baseUrl?: string; fetch?: FetchFn }): Promise<{ claimed: boolean; body?: unknown }> {
  const url = `${(opts.baseUrl ?? '').replace(/\/+$/, '')}${opts.path}`;
  const res = await createClientFetch(opts.fetch === undefined ? {} : { fetch: opts.fetch })(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (res.status >= 400 && res.status < 500) return { claimed: false };
  if (!res.ok) throw await responseError(res, url);
  const body: unknown = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : undefined;
  const claimed = (body as { claimed?: unknown } | undefined)?.claimed;
  return { claimed: claimed === undefined ? true : claimed === true, body };
}

/** The bytes of a base64url string, for example a VAPID public key. */
export function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

interface PushEnv {
  serviceWorker?: { ready: Promise<ServiceWorkerRegistration> };
  Notification?: { permission: NotificationPermission; requestPermission(): Promise<NotificationPermission> };
  hasPushManager: boolean;
}

function browserPushEnv(): PushEnv {
  const g = globalThis as unknown as { navigator?: { serviceWorker?: { ready: Promise<ServiceWorkerRegistration> } }; Notification?: PushEnv['Notification']; PushManager?: unknown };
  return {
    ...(g.navigator?.serviceWorker !== undefined ? { serviceWorker: g.navigator.serviceWorker } : {}),
    ...(g.Notification !== undefined ? { Notification: g.Notification } : {}),
    hasPushManager: g.PushManager !== undefined,
  };
}

export interface PushOptions {
  /** The VAPID public key, base64url (config `client.push.vapidPublicKey`). */
  vapidPublicKey: string;
  /** The `notify` route that stores the subscription (config `client.push.subscribePath`). */
  path: string;
  baseUrl?: string;
  fetch?: FetchFn;
  /** Default: `navigator.serviceWorker.ready`. */
  registration?: ServiceWorkerRegistration;
  /** The browser objects. For tests. */
  env?: PushEnv;
}

/**
 * Subscribes this device to Web Push and posts the subscription (`PushSubscription.toJSON()`) to
 * `path`. It asks for the notification permission when the user has not answered yet. Throws
 * `client.push.unsupported` without service worker or Push API, `client.push.denied` without the
 * permission, and `ClientApiError` when the route refuses.
 *
 * When another account holds the subscription of this browser (409 `notify.subscription.taken`), it
 * makes a new subscription and posts once more. A subscription that this call made and could not
 * save is removed, so the browser never says "subscribed" for a device that the server does not know.
 */
export async function subscribePush(opts: PushOptions): Promise<PushSubscriptionJSON> {
  const env = opts.env ?? browserPushEnv();
  const ready = opts.registration ?? env.serviceWorker?.ready;
  if (ready === undefined || !env.hasPushManager || env.Notification === undefined) {
    throw new LaunchwrightError('client.push.unsupported', 'This browser has no service worker or no Push API');
  }
  let permission = env.Notification.permission;
  if (permission === 'default') permission = await env.Notification.requestPermission();
  if (permission !== 'granted') throw new LaunchwrightError('client.push.denied', 'The user did not allow notifications', { context: { permission } });
  const registration = await ready;
  const make = (): Promise<PushSubscription> => registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(opts.vapidPublicKey) });
  const existing = await registration.pushManager.getSubscription();
  const first = existing ?? (await make());
  try {
    return await postSubscription(first, opts);
  } catch (err) {
    if (errorCode(err) !== 'notify.subscription.taken') {
      // An existing subscription may be saved from an earlier call, so a failed repeat keeps it.
      if (existing === null) await discard(first);
      throw err;
    }
  }
  await first.unsubscribe();
  const second = await make();
  try {
    return await postSubscription(second, opts);
  } catch (err) {
    await discard(second);
    throw err;
  }
}

/** Removes a subscription that the server did not save. The caller throws the error of the post, also when the browser keeps the subscription. */
async function discard(subscription: PushSubscription): Promise<void> {
  await Promise.allSettled([subscription.unsubscribe()]);
}

/** Posts one subscription to the route. Throws `ClientApiError` when the route refuses it. */
async function postSubscription(subscription: PushSubscription, opts: PushOptions): Promise<PushSubscriptionJSON> {
  const json = subscription.toJSON();
  const url = `${(opts.baseUrl ?? '').replace(/\/+$/, '')}${opts.path}`;
  const res = await createClientFetch(opts.fetch === undefined ? {} : { fetch: opts.fetch })(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(json),
  });
  if (!res.ok) throw await responseError(res, url);
  return json;
}

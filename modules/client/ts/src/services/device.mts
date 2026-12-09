// The device of the client: a device key made once and kept, the
// time zone of the device, one launch report per launch to `POST /auth/devices/seen`, and the
// bearer session token of the platforms that declare `bearer` or `native`.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { createClientFetch, type FetchFn, responseError } from './fetch.mts';
import type { Platform } from './platform.mts';

/** The traits of a platform that decide its surface and its session transport. `platform()` gives one. */
export type PlatformTraits = Pick<Platform, 'native' | 'os' | 'surface' | 'bearer'>;

/** A key-value store of one string: `localStorage`, Telegram `DeviceStorage` or a native secure store. */
export interface KeyStore {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  clear(): Promise<void>;
}

/** The storage key of the device key. */
export const DEVICE_KEY_NAME = 'lw.device.key';
/** The storage key of the bearer session token. */
export const SESSION_TOKEN_NAME = 'lw.session.token';

const KEY = /^[A-Za-z0-9_-]{8,64}$/;

/** A store over a Web Storage (`localStorage`). A storage that refuses a write throws from `set`. */
export function webStorageStore(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, name: string): KeyStore {
  return {
    get: async () => storage.getItem(name),
    set: async (value) => storage.setItem(name, value),
    clear: async () => storage.removeItem(name),
  };
}

/** A store in memory: one value per tab. The fallback when the storage refuses writes. */
export function memoryStore(): KeyStore {
  let value: string | null = null;
  return {
    get: async () => value,
    set: async (v) => {
      value = v;
    },
    clear: async () => {
      value = null;
    },
  };
}

function browserStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch (err) {
    // A sandboxed frame throws SecurityError on access: no storage, the per-tab key applies.
    if (err instanceof DOMException) return undefined;
    throw err;
  }
}

/** A new key: 16 random bytes as base64url. */
function newKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let tabKey: string | undefined;

/**
 * The device key: made once and kept in `store` (default: `localStorage`). When the store refuses
 * a write (private mode, a full quota), the key lives for this tab only. A malformed stored value
 * is replaced.
 */
export async function deviceKey(store?: KeyStore): Promise<string> {
  const storage = browserStorage();
  const kept = store ?? (storage === undefined ? undefined : webStorageStore(storage, DEVICE_KEY_NAME));
  if (kept === undefined) return (tabKey ??= newKey());
  const found = await kept.get();
  if (found !== null && KEY.test(found)) return found;
  const fresh = newKey();
  try {
    await kept.set(fresh);
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;
    return (tabKey ??= fresh);
  }
  return fresh;
}

/** The IANA time zone of the device from `Intl`, or undefined for an empty or unknown name. */
export function deviceTimezone(): string | undefined {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone === undefined || zone === '') return undefined;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone;
  } catch (err) {
    if (err instanceof RangeError) return undefined;
    throw err;
  }
}

/** The surface of `auth` for a platform: its `surface`, else the `os` of a native host (else `ios`), else `browser`. */
export function surfaceOf(platform: PlatformTraits): string {
  if (platform.surface !== undefined) return platform.surface;
  return platform.native === true ? (platform.os ?? 'ios') : 'browser';
}

/** The headers that tell `auth` the device of a sign-in: key, surface, time zone, and the bearer transport. */
export async function deviceHeaders(opts: { platform: PlatformTraits; store?: KeyStore }): Promise<Record<string, string>> {
  const zone = deviceTimezone();
  return {
    'x-lw-device': await deviceKey(opts.store),
    'x-lw-surface': surfaceOf(opts.platform),
    ...(zone !== undefined ? { 'x-lw-timezone': zone } : {}),
    ...(usesBearer(opts.platform) ? { 'x-lw-transport': 'bearer' } : {}),
  };
}

export interface ReportOptions {
  /** The platform of the launch, such as `platform()`. */
  platform: PlatformTraits;
  /** The route of the report. Default `/auth/devices/seen`. */
  path?: string;
  baseUrl?: string;
  fetch?: FetchFn;
  store?: KeyStore;
  appVersion?: string;
  /** The `platform` of the Telegram client. */
  tgPlatform?: string;
  locale?: string;
}

let reported: Promise<{ deviceId: string; isNew: boolean }> | undefined;

/**
 * Posts the launch report once per launch: the device key, surface, time zone, locale, app version
 * and Telegram platform. A second call gives the answer of the first. A failure throws
 * `ClientApiError` and the next call tries again.
 */
export function reportDevice(opts: ReportOptions): Promise<{ deviceId: string; isNew: boolean }> {
  reported ??= send(opts).catch((err: unknown) => {
    reported = undefined;
    throw err;
  });
  return reported;
}

async function send(opts: ReportOptions): Promise<{ deviceId: string; isNew: boolean }> {
  const url = `${(opts.baseUrl ?? '').replace(/\/+$/, '')}${opts.path ?? '/auth/devices/seen'}`;
  const zone = deviceTimezone();
  const body = {
    deviceKey: await deviceKey(opts.store),
    surface: surfaceOf(opts.platform),
    ...(zone !== undefined ? { timezone: zone } : {}),
    ...(opts.locale !== undefined ? { locale: opts.locale } : {}),
    ...(opts.appVersion !== undefined ? { appVersion: opts.appVersion } : {}),
    ...(opts.tgPlatform !== undefined ? { tgPlatform: opts.tgPlatform } : {}),
  };
  const res = await createClientFetch(opts.fetch === undefined ? {} : { fetch: opts.fetch })(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await responseError(res, url);
  return (await res.json()) as { deviceId: string; isNew: boolean };
}

/** Forgets the report of this launch. For tests. */
export function resetDeviceReport(): void {
  reported = undefined;
  tabKey = undefined;
}

/** True for a platform that keeps the session as a bearer token, not as a cookie: its `bearer`, else `native`. */
export function usesBearer(platform: PlatformTraits): boolean {
  return platform.bearer ?? platform.native === true;
}

/** The bearer token store of a platform: the given secure store on a native host, else `localStorage`. */
export function sessionTokenStore(platform: PlatformTraits, native?: KeyStore): KeyStore {
  if (platform.native === true) {
    if (native === undefined) throw new LaunchwrightError('client.token.store', 'A native app passes its secure store to sessionTokenStore');
    return native;
  }
  const storage = browserStorage();
  return storage === undefined ? memoryStore() : webStorageStore(storage, SESSION_TOKEN_NAME);
}

/** Keeps the `sessionToken` of a sign-in answer of a bearer session. Gives true when the body had one. */
export async function rememberSession(body: unknown, store: KeyStore): Promise<boolean> {
  const token = (body as { sessionToken?: unknown } | null)?.sessionToken;
  if (typeof token !== 'string' || token === '') return false;
  await store.set(token);
  return true;
}

export interface BearerFetchOptions {
  store: KeyStore;
  /** Called after a 401: the token is cleared, and the app opens its sign-in door. */
  onUnauthorized: () => void;
  fetch?: FetchFn;
}

/**
 * A fetch for the bearer platforms: it sends `Authorization: Session <token>` and
 * `x-lw-transport: bearer`, and never relies on a cookie. A 401 clears the token and calls
 * `onUnauthorized`, so an app never stays signed in with a dead token.
 */
export function bearerFetch(opts: BearerFetchOptions): FetchFn {
  const base: FetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
  return async (url, init) => {
    const token = await opts.store.get();
    const headers = new Headers(init.headers);
    headers.set('x-lw-transport', 'bearer');
    if (token !== null && token !== '') headers.set('authorization', `Session ${token}`);
    const res = await base(url, { ...init, headers, credentials: 'omit' });
    if (res.status === 401) {
      await opts.store.clear();
      opts.onUnauthorized();
    }
    return res;
  };
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bearerFetch,
  deviceHeaders,
  deviceKey,
  type FetchFn,
  type KeyStore,
  memoryStore,
  type Platform,
  pwaPlatform,
  rememberSession,
  reportDevice,
  resetDeviceReport,
  sessionTokenStore,
  surfaceOf,
  usesBearer,
  webPlatform,
} from '../../../src/index.mts';

/** A native app host: the traits that a React Native adapter declares. */
const nativeAndroid: Platform = { ...webPlatform, name: 'native', native: true, os: 'android' };
/** A Mini App host, as `createTelegramPlatform` declares it. */
const miniApp = { surface: 'miniapp', bearer: true } as const;
/** A host of an adapter of the app with no built-in name: a kiosk that keeps a bearer token in the browser. */
const kiosk: Platform = { ...webPlatform, name: 'kiosk', surface: 'kiosk', bearer: true };

afterEach(() => {
  resetDeviceReport();
});

/** A store whose writes fail, as `localStorage` does in a private window with a full quota. */
function refusingStore(): KeyStore {
  return {
    get: async () => null,
    set: async () => {
      throw new DOMException('quota', 'QuotaExceededError');
    },
    clear: async () => undefined,
  };
}

describe('deviceKey', () => {
  it('makes a key once and keeps it in the store', async () => {
    const store = memoryStore();
    const first = await deviceKey(store);
    expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await deviceKey(store)).toBe(first);
  });

  it('keeps one key per tab when the store refuses writes', async () => {
    const store = refusingStore();
    expect(await deviceKey(store)).toBe(await deviceKey(store));
  });
});

describe('reportDevice', () => {
  it('posts the launch report once per launch', async () => {
    const send = vi.fn<FetchFn>(async () => Response.json({ deviceId: 'd1', isNew: true }));
    const store = memoryStore();
    const opts = { platform: miniApp, fetch: send, store, appVersion: '1.2.0', tgPlatform: 'ios' };
    const [a, b] = await Promise.all([reportDevice(opts), reportDevice(opts)]);
    expect(a).toEqual({ deviceId: 'd1', isNew: true });
    expect(b).toBe(a);
    expect(send).toHaveBeenCalledOnce();
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe('/auth/devices/seen');
    expect(JSON.parse(String(init?.body))).toMatchObject({ deviceKey: await deviceKey(store), surface: 'miniapp', appVersion: '1.2.0', tgPlatform: 'ios' });
  });

  it('tries again on the next call after a failure', async () => {
    const send = vi.fn<FetchFn>().mockResolvedValueOnce(Response.json({ error: { code: 'http.error', message: 'down' } }, { status: 503 })).mockResolvedValue(Response.json({ deviceId: 'd1', isNew: false }));
    const opts = { platform: webPlatform, fetch: send, store: memoryStore() };
    await expect(reportDevice(opts)).rejects.toMatchObject({ status: 503 });
    expect(await reportDevice(opts)).toEqual({ deviceId: 'd1', isNew: false });
  });
});

describe('deviceHeaders', () => {
  it('names the device, the surface and the bearer transport of a native app', async () => {
    const store = memoryStore();
    const headers = await deviceHeaders({ platform: nativeAndroid, store });
    expect(headers).toMatchObject({ 'x-lw-device': await deviceKey(store), 'x-lw-surface': 'android', 'x-lw-transport': 'bearer' });
    expect(surfaceOf(webPlatform)).toBe('browser');
    expect(surfaceOf(pwaPlatform)).toBe('pwa');
  });

  it('takes the surface and the bearer transport that an adapter of the app declares', async () => {
    const store = memoryStore();
    expect(await deviceHeaders({ platform: kiosk, store })).toMatchObject({ 'x-lw-surface': 'kiosk', 'x-lw-transport': 'bearer' });
    expect(usesBearer(webPlatform)).toBe(false);
  });
});

describe('sessionTokenStore', () => {
  it('gives the secure store of a native host and refuses a native host without one', () => {
    const secure = memoryStore();
    expect(sessionTokenStore(nativeAndroid, secure)).toBe(secure);
    expect(() => sessionTokenStore(nativeAndroid)).toThrow(expect.objectContaining({ code: 'client.token.store' }));
    expect(sessionTokenStore(kiosk, secure)).not.toBe(secure);
  });
});

describe('bearerFetch', () => {
  it('sends the token in the header and no cookie', async () => {
    const store = memoryStore();
    await rememberSession({ sessionToken: 't'.repeat(43) }, store);
    const send = vi.fn<FetchFn>(async () => new Response(null, { status: 204 }));
    await bearerFetch({ store, onUnauthorized: vi.fn(), fetch: send })('/auth/session', { method: 'GET' });
    const init = send.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get('authorization')).toBe(`Session ${'t'.repeat(43)}`);
    expect(init?.credentials).toBe('omit');
  });

  it('clears the token and opens the sign-in door on a 401', async () => {
    const store = memoryStore();
    await store.set('t'.repeat(43));
    const onUnauthorized = vi.fn();
    await bearerFetch({ store, onUnauthorized, fetch: async () => new Response(null, { status: 401 }) })('/auth/session', { method: 'GET' });
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(await store.get()).toBeNull();
  });
});

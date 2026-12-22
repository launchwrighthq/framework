// The PWA: manifest from the tenant brand, session carry-over and Web Push subscribe.
import { describe, expect, it, vi } from 'vitest';
import { base64UrlToBytes, buildManifest, type ManifestBrand, claimSession, type FetchFn, manifestResponse, pwaPlatform, subscribePush, takeSessionClaim, withClaim } from '../../../src/index.mts';

const icons = [
  { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
  { src: '/brand/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];

const brand: ManifestBrand = {
  name: 'Acme',
  title: 'Acme Notes',
  manifest: { shortName: 'Acme', description: 'Stories', themeColor: '#6750a4', backgroundColor: '#ffffff', startUrl: '/app' },
};

describe('buildManifest', () => {
  it('builds the manifest of a tenant brand', () => {
    const m = buildManifest(brand, { icons, lang: 'en', dir: 'ltr' });
    expect(m).toEqual({
      id: '/app',
      name: 'Acme Notes',
      short_name: 'Acme',
      description: 'Stories',
      start_url: '/app',
      scope: '/',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: '#6750a4',
      lang: 'en',
      dir: 'ltr',
      icons,
    });
    expect(manifestResponse(m).headers.get('cache-control')).toBe('public, max-age=3600');
  });

  it('puts a carry-over token in start_url, keeps the id stable, and is never cached', async () => {
    const m = buildManifest(brand, { icons, claim: { token: 'tok 1' } });
    expect(m.start_url).toBe('/app?lw_claim=tok%201');
    expect(m.id).toBe('/app');
    const res = manifestResponse(m);
    expect(res.headers.get('content-type')).toBe('application/manifest+json; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(withClaim('/a?x=1#top', 't', 'c')).toBe('/a?x=1&c=t#top');
  });

  it('refuses icons without the 192 and 512 sizes', () => {
    expect(() => buildManifest(brand, { icons: [icons[0] as (typeof icons)[0]] })).toThrow(expect.objectContaining({ code: 'client.manifest.icons' }));
  });
});

describe('session carry-over', () => {
  it('takes the token from the address and removes it', () => {
    const replaceState = vi.fn();
    const win = { location: { href: 'https://acme.test/app?lw_claim=abc&tab=2#x' }, history: { state: { a: 1 }, replaceState } };
    expect(takeSessionClaim({ window: win })).toBe('abc');
    expect(replaceState).toHaveBeenCalledWith({ a: 1 }, '', '/app?tab=2#x');
    expect(takeSessionClaim({ window: { ...win, location: { href: 'https://acme.test/app' } } })).toBeUndefined();
  });

  it('spends the token, and gives claimed false for a refused token', async () => {
    const fetch = vi.fn<FetchFn>(async () => Response.json({ claimed: true }));
    expect(await claimSession('abc', { path: '/auth/claim', fetch })).toEqual({ claimed: true, body: { claimed: true } });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1].body))).toEqual({ token: 'abc' });
    expect(await claimSession('abc', { path: '/auth/claim', fetch: async () => Response.json({ claimed: false }) })).toMatchObject({ claimed: false });
    expect(await claimSession('abc', { path: '/auth/claim', fetch: async () => new Response(null, { status: 410 }) })).toEqual({ claimed: false });
    await expect(claimSession('abc', { path: '/auth/claim', fetch: async () => new Response('down', { status: 503 }) })).rejects.toMatchObject({ kind: 'server' });
  });

  it('has a pwa platform', () => {
    expect(pwaPlatform.name).toBe('pwa');
    expect(pwaPlatform.isHost()).toBe(false);
  });
});

describe('subscribePush', () => {
  const key = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

  function env(permission: NotificationPermission, existing: PushSubscription | null = null) {
    const json = { endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } };
    const unsubscribe = vi.fn(async () => true);
    const subscribe = vi.fn(async () => ({ toJSON: () => json, unsubscribe }) as unknown as PushSubscription);
    const registration = { pushManager: { getSubscription: async () => existing, subscribe } } as unknown as ServiceWorkerRegistration;
    const requestPermission = vi.fn(async (): Promise<NotificationPermission> => 'granted');
    return { json, subscribe, unsubscribe, requestPermission, env: { serviceWorker: { ready: Promise.resolve(registration) }, Notification: { permission, requestPermission }, hasPushManager: true } };
  }

  it('asks for permission, subscribes with the VAPID key and posts the subscription', async () => {
    const e = env('default');
    const fetch = vi.fn<FetchFn>(async () => new Response(null, { status: 201 }));
    expect(await subscribePush({ vapidPublicKey: key, path: '/notify/push/subscriptions', fetch, env: e.env })).toEqual(e.json);
    expect(e.requestPermission).toHaveBeenCalled();
    const options = e.subscribe.mock.calls[0]?.[0 as never] as unknown as PushSubscriptionOptionsInit;
    expect(options.userVisibleOnly).toBe(true);
    expect(options.applicationServerKey).toEqual(base64UrlToBytes(key));
    expect((options.applicationServerKey as Uint8Array).length).toBe(65);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/notify/push/subscriptions');
    expect(JSON.parse(String(init?.body))).toEqual(e.json);
  });

  const TAKEN = () => Response.json({ error: { code: 'notify.subscription.taken', message: 'taken' } }, { status: 409 });
  const other = { endpoint: 'https://push.test/other', keys: { p256dh: 'o', auth: 'o' } };

  it('makes a new subscription and posts once more when another account holds the old one', async () => {
    const dropped = vi.fn(async () => true);
    const e = env('granted', { toJSON: () => other, unsubscribe: dropped } as unknown as PushSubscription);
    const fetch = vi.fn<FetchFn>().mockResolvedValueOnce(TAKEN()).mockResolvedValueOnce(new Response(null, { status: 201 }));
    expect(await subscribePush({ vapidPublicKey: key, path: '/p', fetch, env: e.env })).toEqual(e.json);
    expect([dropped.mock.calls.length, e.subscribe.mock.calls.length, e.unsubscribe.mock.calls.length]).toEqual([1, 1, 0]);
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)))).toEqual([other, e.json]);
  });

  it('posts at most twice and leaves no subscription behind after a second refusal', async () => {
    const e = env('granted');
    const fetch = vi.fn<FetchFn>(async () => TAKEN());
    await expect(subscribePush({ vapidPublicKey: key, path: '/p', fetch, env: e.env })).rejects.toMatchObject({ code: 'notify.subscription.taken' });
    expect([fetch.mock.calls.length, e.unsubscribe.mock.calls.length]).toEqual([2, 2]);
  });

  it('removes the subscription of a failed post and keeps the error of the post', async () => {
    const e = env('granted');
    await expect(subscribePush({ vapidPublicKey: key, path: '/p', env: e.env, fetch: async () => new Response('down', { status: 503 }) })).rejects.toMatchObject({ kind: 'server' });
    expect(e.unsubscribe).toHaveBeenCalledTimes(1);
    const broken = env('granted');
    broken.unsubscribe.mockRejectedValue(new Error('no push service'));
    await expect(subscribePush({ vapidPublicKey: key, path: '/p', env: broken.env, fetch: async () => new Response('down', { status: 503 }) })).rejects.toMatchObject({ kind: 'server' });
  });

  it('refuses without permission or support, and reports a refused post', async () => {
    await expect(subscribePush({ vapidPublicKey: key, path: '/p', env: env('denied').env })).rejects.toMatchObject({ code: 'client.push.denied' });
    await expect(subscribePush({ vapidPublicKey: key, path: '/p', env: { hasPushManager: false } })).rejects.toMatchObject({ code: 'client.push.unsupported' });
    await expect(
      subscribePush({ vapidPublicKey: key, path: '/p', env: env('granted').env, fetch: async () => Response.json({ error: { code: 'notify.invalid', message: 'bad' } }, { status: 422 }) }),
    ).rejects.toMatchObject({ code: 'notify.invalid', kind: 'invalid' });
  });
});

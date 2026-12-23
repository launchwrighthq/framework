// The end-user routes of notify under /v1/notifications and /v1/unsubscribe.
import { pushAsk } from '@launchwrighthq/client';
import { DB } from '@launchwrighthq/db';
import { provider, z } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { defineNotification, deliveries, inbox, NOTIFY, NOTIFY_ACCOUNTS, preferences, subscriptions } from '../../src/index.mts';
import { createNotifyClient } from '../../src/ui/index.mts';
import { pushKeys } from '../support/recorded.mts';
import { type RoutesApp, routesApp, TENANT } from '../support/routes-app.mts';

const VISITOR = '00000000-0000-4000-8000-0000000000e1';
const DEVICE = '00000000-0000-4000-8000-0000000000d1';

const news = defineNotification({
  type: 'shop.news',
  schema: z.object({ n: z.number() }),
  channels: { 'in-app': (p) => ({ text: `News ${p.n}` }), log: (p) => ({ text: `News ${p.n}` }) },
  defaults: {},
  digestible: false,
  source: 'auto',
});

const shop = provider({ name: 'shop', requires: ['notify'], register: (app) => void app.get(NOTIFY).register(news) });

const accounts = provider({
  name: 'accounts',
  register(app) {
    app.instance(NOTIFY_ACCOUNTS, {
      timezoneOf: async () => 'UTC',
      timezonesOf: async (_tenantId, userIds) => new Map(userIds.map((id) => [id, 'UTC'])),
      devices: async () => [{ id: DEVICE, name: 'Laptop', surface: 'browser', browser: 'Firefox', os: 'Linux', lastSeenAt: new Date('2026-11-13T09:00:00Z') }],
      visitorOf: async (ctx) => (ctx.req.headers.get('x-test-visitor') === '1' ? VISITOR : undefined),
    });
  },
});

let t: RoutesApp | undefined;
afterEach(async () => {
  await t?.app.shutdown();
  t = undefined;
});

const json = (method: string, body: unknown, user?: string) => ({ method, body: JSON.stringify(body), ...(user !== undefined ? { user } : {}) });

async function inboxItem(userId: string, body: string, createdAt = new Date('2026-11-13T09:00:00Z')): Promise<string> {
  const [row] = await t!.app.get(DB).insert(inbox).values({ tenantId: TENANT, userId, type: 'shop.news', body, createdAt }).returning();
  return row!.id;
}

describe('POST /v1/notifications/push-subscriptions', () => {
  it('stores the subscription that client subscribePush posts', async () => {
    t = await routesApp({ providers: [shop] });
    const { subscription } = pushKeys();
    const res = await t.request('/v1/notifications/push-subscriptions', json('POST', { ...subscription, expirationTime: null }, 'u1'));
    expect(res.status).toBe(201);
    const [row] = await t.app.get(DB).select().from(subscriptions);
    expect(row).toMatchObject({ userId: 'u1', channel: 'webpush', address: subscription.endpoint, tenantId: TENANT });
    const gone = await t.request('/v1/notifications/push-subscriptions', json('DELETE', { endpoint: subscription.endpoint }, 'u2'));
    expect(gone.status).toBe(404);
    expect((await t.request('/v1/notifications/push-subscriptions', json('DELETE', { endpoint: subscription.endpoint }, 'u1'))).status).toBe(204);
    expect(await t.app.get(DB).select().from(subscriptions)).toEqual([]);
  });

  it('stores the subscription that client pushAsk().accept() posts on its default path', async () => {
    t = await routesApp({ providers: [shop] });
    const routes = t;
    const { subscription, vapid } = pushKeys();
    const registration = {
      pushManager: { getSubscription: async () => null, subscribe: async () => ({ toJSON: () => subscription }) },
    } as unknown as ServiceWorkerRegistration;
    const ask = pushAsk({
      vapidPublicKey: vapid.publicKey,
      fetch: (url, init) => routes.request(url, { ...init, user: 'u1' }),
      env: {
        permission: 'granted',
        ios: false,
        standalone: false,
        push: { serviceWorker: { ready: Promise.resolve(registration) }, Notification: { permission: 'granted', requestPermission: async () => 'granted' }, hasPushManager: true },
      },
    });
    await ask.accept();
    const [row] = await t.app.get(DB).select().from(subscriptions);
    expect(row).toMatchObject({ userId: 'u1', channel: 'webpush', address: subscription.endpoint });
  });

  it('refuses the endpoint of another user without proof and lets the owner refresh it', async () => {
    t = await routesApp({ providers: [shop] });
    const { subscription } = pushKeys();
    expect((await t.request('/v1/notifications/push-subscriptions', json('POST', subscription, 'u1'))).status).toBe(201);
    const other = { ...subscription, keys: pushKeys().subscription.keys };
    const taken = await t.request('/v1/notifications/push-subscriptions', json('POST', other, 'u2'));
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ error: { code: 'notify.subscription.taken' } });
    expect((await t.request('/v1/notifications/push-subscriptions', json('POST', other, 'u1'))).status).toBe(201);
    const rows = await t.app.get(DB).select().from(subscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: 'u1', keys: other.keys });
  });

  it('moves the row of a shared browser to the next user who shows the same keys or session device', async () => {
    t = await routesApp({ providers: [shop] });
    const { subscription } = pushKeys();
    await t.request('/v1/notifications/push-subscriptions', { ...json('POST', subscription, 'u1'), headers: { 'x-test-device': DEVICE } });
    // The same browser: the same push keys.
    expect((await t.request('/v1/notifications/push-subscriptions', json('POST', subscription, 'u2'))).status).toBe(201);
    expect(await t.app.get(NOTIFY).subscriptions.list('u1')).toEqual([]);
    expect(await t.app.get(NOTIFY).subscriptions.list('u2')).toHaveLength(1);
    // New keys of the same browser: the session device proves it.
    const renewed = { ...subscription, keys: pushKeys().subscription.keys };
    const byDevice = await t.request('/v1/notifications/push-subscriptions', { ...json('POST', renewed, 'u3'), headers: { 'x-test-device': DEVICE } });
    expect(byDevice.status).toBe(201);
    const [row] = await t.app.get(DB).select().from(subscriptions);
    expect(row).toMatchObject({ userId: 'u3', keys: renewed.keys, deviceId: DEVICE, tenantId: TENANT });
  });

  it('refuses a request without a session and a bad subscription', async () => {
    t = await routesApp({ providers: [shop] });
    expect((await t.request('/v1/notifications/push-subscriptions', json('POST', pushKeys().subscription))).status).toBe(401);
    const bad = await t.request('/v1/notifications/push-subscriptions', json('POST', { endpoint: 'http://push.example/x', keys: {} }, 'u1'));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'notify.input.invalid' } });
  });

  it('stores the subscription of a visitor and lists the subscriptions per device', async () => {
    t = await routesApp({ providers: [shop, accounts] });
    const visitor = pushKeys('https://fcm.googleapis.com/fcm/send/visitor').subscription;
    expect((await t.request('/v1/notifications/push-subscriptions/visitor', json('POST', visitor))).status).toBe(401);
    const res = await t.request('/v1/notifications/push-subscriptions/visitor', { ...json('POST', visitor), headers: { 'x-test-visitor': '1' } });
    expect(res.status).toBe(201);
    const [row] = await t.app.get(DB).select().from(subscriptions);
    expect(row).toMatchObject({ userId: null, visitorId: VISITOR });
    // At sign-in the same browser posts the visitor's endpoint again: the row moves to the user.
    const adopted = await t.request('/v1/notifications/push-subscriptions', { ...json('POST', visitor, 'u1'), headers: { 'x-test-visitor': '1' } });
    expect(adopted.status).toBe(201);
    const [moved] = await t.app.get(DB).select().from(subscriptions);
    expect(moved).toMatchObject({ userId: 'u1', visitorId: null });
    // Another user without the keys cannot take the row over.
    const guess = { ...visitor, keys: pushKeys().subscription.keys };
    expect((await t.request('/v1/notifications/push-subscriptions', json('POST', guess, 'u2'))).status).toBe(409);
    await t.request('/v1/notifications/push-subscriptions', { ...json('POST', visitor, 'u1'), headers: { 'x-lw-device-id': DEVICE } });
    const devices = (await (await t.request('/v1/notifications/devices', { user: 'u1' })).json()) as { devices: Array<{ id: string; subscriptions: unknown[] }>; unassigned: unknown[] };
    expect(devices.devices).toEqual([expect.objectContaining({ id: DEVICE, name: 'Laptop', subscriptions: [expect.objectContaining({ channel: 'webpush', deviceId: DEVICE })] })]);
    expect(devices.unassigned).toEqual([]);
  });

  it('lets a visitor remove the own subscription and no other', async () => {
    t = await routesApp({ providers: [shop, accounts] });
    const visitor = pushKeys('https://fcm.googleapis.com/fcm/send/visitor').subscription;
    const user = pushKeys('https://fcm.googleapis.com/fcm/send/user').subscription;
    const path = '/v1/notifications/push-subscriptions/visitor';
    const asVisitor = { headers: { 'x-test-visitor': '1' } };
    await t.request(path, { ...json('POST', visitor), ...asVisitor });
    await t.request('/v1/notifications/push-subscriptions', json('POST', user, 'u1'));
    expect((await t.request(path, json('DELETE', { endpoint: visitor.endpoint }))).status).toBe(401);
    expect((await t.request(path, { ...json('DELETE', { endpoint: user.endpoint }), ...asVisitor })).status).toBe(404);
    expect((await t.request(path, { ...json('DELETE', { endpoint: visitor.endpoint }), ...asVisitor })).status).toBe(204);
    expect((await t.app.get(DB).select().from(subscriptions)).map((r) => r.address)).toEqual([user.endpoint]);
  });

  it('moves a push token to the next user of an install that sends its secret', async () => {
    t = await routesApp({ providers: [shop], notify: { drivers: { expo: {} } } });
    const path = '/v1/notifications/push-subscriptions';
    const body = { channel: 'expo', token: 'ExponentPushToken[abc]', installSecret: 'a'.repeat(64) };
    const added = await t.request(path, json('POST', body, 'u1'));
    expect(added.status).toBe(201);
    expect(await added.text()).not.toMatch(/install/i);
    expect((await t.request(path, json('POST', { ...body, installSecret: 'b'.repeat(64) }, 'u2'))).status).toBe(409);
    expect((await t.request(path, json('POST', body, 'u2'))).status).toBe(201);
    expect((await t.app.get(DB).select().from(subscriptions)).map((r) => r.userId)).toEqual(['u2']);
  });
});

describe('PUT /v1/notifications/preferences with a switch', () => {
  it('sets, shows and clears the switch of a whole channel', async () => {
    t = await routesApp({ providers: [shop] });
    const path = '/v1/notifications/preferences';
    const put = (mode: string) => t!.request(path, json('PUT', { type: '*', channel: 'in-app', mode }, 'u1'));
    expect(await (await put('off')).json()).toEqual({ type: '*', channel: 'in-app', mode: 'off' });
    const read = async () => (await (await t!.request(path, { user: 'u1' })).json()) as { cells: Array<{ channel: string; mode: string }>; switches: unknown[] };
    const off = await read();
    expect(off.switches).toEqual([{ type: '*', channel: 'in-app', mode: 'off' }]);
    expect(new Set(off.cells.filter((c) => c.channel === 'in-app').map((c) => c.mode))).toEqual(new Set(['off']));
    expect(await (await put('default')).json()).toEqual({ type: '*', channel: 'in-app', mode: null });
    expect((await read()).switches).toEqual([]);
  });
});

describe('/v1/notifications/push-subscriptions/:id and /v1/notifications/devices', () => {
  it('lists each subscription with its device label and the current flag, and deletes one by id', async () => {
    t = await routesApp({ providers: [shop, accounts] });
    const laptop = pushKeys('https://fcm.googleapis.com/fcm/send/laptop').subscription;
    const phone = pushKeys('https://fcm.googleapis.com/fcm/send/phone').subscription;
    const added = await t.request('/v1/notifications/push-subscriptions', { ...json('POST', laptop, 'u1'), headers: { 'x-lw-device-id': DEVICE } });
    expect(await added.json()).toMatchObject({ channel: 'webpush', deviceId: DEVICE, label: 'Laptop', current: true });
    expect((await t.request('/v1/notifications/push-subscriptions', json('POST', phone, 'u1'))).status).toBe(201);
    type View = { id: string; label: string | null; current: boolean };
    const list = (await (await t.request(`/v1/notifications/devices?current=${encodeURIComponent(phone.endpoint)}`, { user: 'u1' })).json()) as {
      devices: Array<{ subscriptions: View[] }>;
      unassigned: View[];
    };
    expect(list.devices[0]?.subscriptions).toEqual([expect.objectContaining({ label: 'Laptop', current: false })]);
    expect(list.unassigned).toEqual([expect.objectContaining({ label: null, current: true })]);
    const phoneId = list.unassigned[0]?.id ?? '';
    expect((await t.request(`/v1/notifications/push-subscriptions/${phoneId}`, { method: 'DELETE', user: 'u2' })).status).toBe(404);
    expect((await t.request('/v1/notifications/push-subscriptions/not-a-uuid', { method: 'DELETE', user: 'u1' })).status).toBe(404);
    expect((await t.request(`/v1/notifications/push-subscriptions/${phoneId}`, { method: 'DELETE', user: 'u1' })).status).toBe(204);
    expect((await t.app.get(DB).select().from(subscriptions)).map((s) => s.address)).toEqual([laptop.endpoint]);
  });
});

describe('/v1/notifications/inbox', () => {
  it('lists the items of the user with the unread count, and reads and deletes them', async () => {
    t = await routesApp({ providers: [shop] });
    const one = await inboxItem('u1', 'one', new Date('2026-11-13T09:00:00Z'));
    const two = await inboxItem('u1', 'two', new Date('2026-11-13T10:00:00Z'));
    await inboxItem('u2', 'other');
    await t.app.get(DB).insert(deliveries).values({ id: one, tenantId: TENANT, source: 'request:1', type: 'shop.news', userId: 'u1', channel: 'in-app', address: 'u1', locale: 'en', payload: {}, state: 'sent', availableAt: new Date(0) });
    const list = (await (await t.request('/v1/notifications/inbox', { user: 'u1' })).json()) as { items: Array<{ id: string; body: string }>; unread: number };
    expect(list.items.map((i) => i.body)).toEqual(['two', 'one']);
    expect(list.unread).toBe(2);
    const read = await t.request('/v1/notifications/inbox/read', json('POST', { ids: [one] }, 'u1'));
    expect(await read.json()).toEqual({ read: 1, unread: 1 });
    const [opened] = await t.app.get(DB).select().from(deliveries).where(eq(deliveries.id, one));
    expect(opened!.openedAt).not.toBeNull();
    expect(await (await t.request('/v1/notifications/inbox/unread-count', { user: 'u1' })).json()).toEqual({ unread: 1 });
    expect((await t.request(`/v1/notifications/inbox/${two}`, { method: 'DELETE', user: 'u2' })).status).toBe(404);
    expect((await t.request(`/v1/notifications/inbox/${two}`, { method: 'DELETE', user: 'u1' })).status).toBe(204);
    expect(await (await t.request('/v1/notifications/inbox/read', json('POST', {}, 'u1'))).json()).toEqual({ read: 0, unread: 0 });
  });

  it('streams the unread count and each new item', async () => {
    const clock = fakeClock('2026-11-13T09:00:00Z');
    t = await routesApp({ providers: [shop], clock, notify: { stream: { pollMs: 1_000, maxMs: 60_000 } } });
    await inboxItem('u1', 'before', new Date('2026-11-13T08:59:00Z'));
    const res = await t.request('/v1/notifications/inbox/stream', { user: 'u1' });
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const next = async () => decoder.decode((await reader.read()).value);
    expect(await next()).toBe('event: unread\ndata: {"unread":1}\n\n');
    await inboxItem('u1', 'fresh', new Date('2026-11-13T09:00:00.500Z'));
    await clock.advance(1_000);
    expect(await next()).toContain('"body":"fresh"');
    expect(await next()).toBe('event: unread\ndata: {"unread":2}\n\n');
    await reader.cancel();
  });

  it('reads only the rows after the last one sent on each of 3 polls', async () => {
    const clock = fakeClock('2026-11-13T09:00:00Z');
    t = await routesApp({ providers: [shop], clock, notify: { stream: { pollMs: 1_000, maxMs: 60_000 } } });
    for (const n of [1, 2, 3, 4, 5]) await inboxItem('u1', `old ${n}`, new Date('2026-11-13T08:59:00Z'));
    const box = t.app.get(NOTIFY).inbox;
    const after = box.after.bind(box);
    const unreadCount = box.unreadCount.bind(box);
    const read: number[] = [];
    let counts = 0;
    let waiting: { n: number; done: () => void } | undefined;
    const polled = (n: number) => new Promise<void>((done) => (read.length >= n ? done() : (waiting = { n, done })));
    box.after = async (...args) => {
      const rows = await after(...args);
      read.push(rows.length);
      if (waiting !== undefined && read.length >= waiting.n) waiting.done();
      return rows;
    };
    box.unreadCount = async (userId) => {
      counts += 1;
      return unreadCount(userId);
    };
    const res = await t.request('/v1/notifications/inbox/stream', { user: 'u1' });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const next = async () => decoder.decode((await reader.read()).value);
    expect(await next()).toBe('event: unread\ndata: {"unread":5}\n\n');
    for (const [poll, at] of [[1, '2026-11-13T09:00:00.500Z'], [2, '2026-11-13T09:00:01.500Z']] as const) {
      await polled(poll);
      await inboxItem('u1', `fresh ${poll}`, new Date(at));
      await clock.advance(1_000);
      expect(await next()).toContain(`"body":"fresh ${poll}"`);
      expect(await next()).toBe(`event: unread\ndata: {"unread":${5 + poll}}\n\n`);
    }
    await reader.cancel();
    expect(read).toEqual([0, 1, 1]);
    expect(counts).toBe(3);
  });
});

describe('/v1/notifications preferences, quiet hours and mutes', () => {
  it('reads and sets a preference cell of the user', async () => {
    t = await routesApp({ providers: [shop] });
    const put = await t.request('/v1/notifications/preferences', json('PUT', { type: 'shop.news', channel: 'log', mode: 'off' }, 'u1'));
    expect(await put.json()).toEqual({ type: 'shop.news', channel: 'log', mode: 'off', defaultMode: 'instant', custom: true });
    const [row] = await t.app.get(DB).select().from(preferences);
    expect(row).toMatchObject({ userId: 'u1', tenantId: TENANT, mode: 'off' });
    const bad = await t.request('/v1/notifications/preferences', json('PUT', { type: 'shop.news', channel: 'sms', mode: 'off' }, 'u1'));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'notify.preference.channel' } });
    const cells = (await (await t.request('/v1/notifications/preferences', { user: 'u1' })).json()) as { cells: unknown[] };
    expect(cells.cells).toContainEqual({ type: 'shop.news', channel: 'log', mode: 'off', defaultMode: 'instant', custom: true });
  });

  it('sets, reads and clears the quiet hours', async () => {
    t = await routesApp({ providers: [shop] });
    const quiet = { timezone: 'Europe/Berlin', start: '22:00', end: '07:00' };
    expect(await (await t.request('/v1/notifications/quiet', json('PUT', quiet, 'u1'))).json()).toEqual({ quiet });
    expect((await t.request('/v1/notifications/quiet', json('PUT', { ...quiet, timezone: 'Mars/Base' }, 'u1'))).status).toBe(400);
    expect((await t.request('/v1/notifications/quiet', { method: 'DELETE', user: 'u1' })).status).toBe(204);
    expect(await (await t.request('/v1/notifications/quiet', { user: 'u1' })).json()).toEqual({ quiet: null });
  });

  it('mutes a type and stops its routing', async () => {
    t = await routesApp({ providers: [shop] });
    const add = await t.request('/v1/notifications/mutes', json('POST', { type: 'shop.news' }, 'u1'));
    expect(add.status).toBe(201);
    const mute = (await add.json()) as { id: string };
    expect(await (await t.request('/v1/notifications/mutes', { user: 'u1' })).json()).toEqual({ mutes: [expect.objectContaining({ id: mute.id, type: 'shop.news', subject: null, until: null })] });
    const routed = await t.app.get(NOTIFY).route({ requestId: '00000000-0000-7000-8000-000000000001', type: 'shop.news', payload: { n: 1 }, recipients: [{ userId: 'u1' }] }, TENANT);
    expect(routed.muted).toBe(1);
    expect((await t.request(`/v1/notifications/mutes/${mute.id}`, { method: 'DELETE', user: 'u2' })).status).toBe(404);
    expect((await t.request(`/v1/notifications/mutes/${mute.id}`, { method: 'DELETE', user: 'u1' })).status).toBe(204);
    expect((await t.request('/v1/notifications/mutes', json('POST', { type: 'shop.unknown' }, 'u1'))).status).toBe(400);
  });

  it('mutes and unmutes through the notify/ui client on the real routes', async () => {
    t = await routesApp({ providers: [shop] });
    const routes = t;
    const fetch = ((url: string, init: RequestInit) => routes.request(url, { ...init, user: 'u1' })) as unknown as typeof globalThis.fetch;
    const client = createNotifyClient({ fetch, csrf: () => undefined });
    const mute = await client.mute('shop.news');
    expect(await client.mutes()).toEqual([mute]);
    expect(mute).toMatchObject({ type: 'shop.news', subject: null, until: null });
    await client.unmute(mute.id);
    expect(await client.mutes()).toEqual([]);
  });
});

describe('POST /v1/notifications/opened', () => {
  it('records the open of a mark without a session and tells nothing about unknown marks', async () => {
    t = await routesApp({ providers: [shop] });
    const mark = `n${'a'.repeat(24)}`;
    await t.app.get(DB).insert(deliveries).values({ tenantId: TENANT, source: 'request:1', type: 'shop.news', userId: 'u1', channel: 'log', address: 'x', locale: 'en', payload: {}, state: 'sent', availableAt: new Date(0), openMark: mark });
    expect((await t.request('/v1/notifications/opened', json('POST', { mark }))).status).toBe(204);
    const [row] = await t.app.get(DB).select().from(deliveries);
    expect(row!.openedAt).not.toBeNull();
    expect((await t.request('/v1/notifications/opened', json('POST', { mark: `n${'b'.repeat(24)}` }))).status).toBe(204);
    expect((await t.request('/v1/notifications/opened', json('POST', { mark: 'nope' }))).status).toBe(400);
  });
});

describe('/v1/unsubscribe/:token', () => {
  it('shows the type, then stops it on POST so routing sends nothing', async () => {
    t = await routesApp({ providers: [shop] });
    const url = t.app.get(NOTIFY).unsubscribeUrl('u1', TENANT, 'shop.news')!;
    const path = new URL(url).pathname;
    expect(await (await t.request(path)).json()).toEqual({ type: 'shop.news', done: false });
    const html = await t.request(path, { headers: { accept: 'text/html' } });
    expect(await html.text()).toContain('<form method="post">');
    const done = await t.request(path, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(await done.json()).toEqual({ type: 'shop.news', done: true, channels: ['in-app', 'log'] });
    const routed = await t.app.get(NOTIFY).route({ requestId: '00000000-0000-7000-8000-000000000002', type: 'shop.news', payload: { n: 1 }, recipients: [{ userId: 'u1' }] }, TENANT);
    expect(routed).toMatchObject({ off: 2, queued: 0 });
  });

  it('gives 404 for a token with a bad signature', async () => {
    t = await routesApp({ providers: [shop] });
    const url = t.app.get(NOTIFY).unsubscribeUrl('u1', TENANT, 'shop.news')!;
    const forged = `${url.slice(0, -2)}xx`;
    const res = await t.request(new URL(forged).pathname, { method: 'POST' });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'notify.unsubscribe.invalid' } });
  });
});

// The install secret of a token subscription: the proof that lets a push token move to the next
// user of one install.
import type { App } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { deliveries, digestItems, subscriptions } from '../../../src/index.mts';
import { FakeRecipientResolver } from '../../../src/testing/index.mts';
import { type NotifyApp, notifyApp } from '../../support/notify-app.mts';

const TOKEN = 'ExponentPushToken[abc]';
const SECRET = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const T1 = '0190f0f0-0000-7000-8000-000000000001';
const T2 = '0190f0f0-0000-7000-8000-000000000002';

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
});

async function setup(): Promise<NotifyApp> {
  const h = await notifyApp({ types: [], resolver: new FakeRecipientResolver() });
  current = h.app;
  return h;
}

const owners = async (h: NotifyApp) => (await h.db.select().from(subscriptions)).map((r) => r.userId);

describe('Subscriptions with an install secret', () => {
  it('moves a push token to a user who gives the secret of the install', async () => {
    const h = await setup();
    await h.notify.subscriptions.subscribe('u1', 'expo', TOKEN, { tenantId: T1, installSecret: SECRET });
    await h.notify.subscriptions.subscribe('u2', 'expo', TOKEN, { tenantId: T1, installSecret: SECRET });
    expect(await owners(h)).toEqual(['u2']);
    await h.notify.subscriptions.subscribe('u1', 'expo', TOKEN, { tenantId: T1, installSecret: SECRET });
    expect(await owners(h)).toEqual(['u1']);
  });

  it.each([
    ['expo', TOKEN, TOKEN],
    ['webpush', { endpoint: 'https://push.example/abc', keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } }, JSON.stringify({ endpoint: 'https://push.example/abc', keys: { auth: 'older', p256dh: 'p' } })],
  ] as const)('ends what waits for the first user when a %s device moves, and nothing else', async (channel, device, address) => {
    const h = await setup();
    const waits = (userId: string, to: string, state: string) => ({ source: `request:${userId}:${to}:${state}`, type: 't.x', userId, channel, address: to, locale: 'en', payload: {}, state, availableAt: new Date() });
    const other = 'ExponentPushToken[other]';
    await h.notify.subscriptions.subscribe('u1', channel, device, { tenantId: T1, installSecret: SECRET });
    await h.db.insert(deliveries).values([waits('u1', address, 'pending'), waits('u1', address, 'sent'), waits('u1', other, 'pending'), waits('u3', address, 'pending')]);
    await h.db.insert(digestItems).values([address, other].map((to) => ({ source: `request:${to}`, type: 't.x', userId: 'u1', channel, address: to, mode: 'daily', locale: 'en', timezone: 'UTC', payload: {} })));
    await h.notify.subscriptions.subscribe('u1', channel, device, { tenantId: T1, installSecret: SECRET });
    expect(await h.db.select().from(digestItems)).toHaveLength(2);
    await h.notify.subscriptions.subscribe('u2', channel, device, { tenantId: T1, installSecret: SECRET });
    const rows = await h.db.select().from(deliveries);
    expect(rows.map((r) => [r.userId, r.address === address, r.state, r.lastError]).sort()).toEqual([
      ['u1', false, 'pending', null],
      ['u1', true, 'failed', 'notify.subscription.moved'],
      ['u1', true, 'sent', null],
      ['u3', true, 'pending', null],
    ]);
    expect((await h.db.select().from(digestItems)).map((r) => r.address)).toEqual([other]);
  });

  it('refuses another secret, no secret, another tenant, and a row without a secret', async () => {
    const h = await setup();
    const taken = { code: 'notify.subscription.taken' };
    await h.notify.subscriptions.subscribe('u1', 'expo', TOKEN, { tenantId: T1, installSecret: SECRET });
    await expect(h.notify.subscriptions.subscribe('u2', 'expo', TOKEN, { tenantId: T1, installSecret: OTHER })).rejects.toMatchObject(taken);
    await expect(h.notify.subscriptions.subscribe('u2', 'expo', TOKEN, { tenantId: T1 })).rejects.toMatchObject(taken);
    await expect(h.notify.subscriptions.subscribe('u2', 'expo', TOKEN, { tenantId: T2, installSecret: SECRET })).rejects.toMatchObject(taken);
    await h.notify.subscriptions.subscribe('u1', 'expo', 'ExponentPushToken[old]', { tenantId: T1 });
    await expect(h.notify.subscriptions.subscribe('u2', 'expo', 'ExponentPushToken[old]', { tenantId: T1, installSecret: SECRET })).rejects.toMatchObject(taken);
    expect(await owners(h)).toEqual(['u1', 'u1']);
  });

  it('lets the owner add the secret later, and keeps it on a refresh without one', async () => {
    const h = await setup();
    await h.notify.subscriptions.subscribe('u1', 'expo', TOKEN, { tenantId: T1 });
    await h.notify.subscriptions.subscribe('u1', 'expo', TOKEN, { tenantId: T1, installSecret: SECRET });
    await h.notify.subscriptions.subscribe('u1', 'expo', TOKEN, { tenantId: T1 });
    await h.notify.subscriptions.subscribe('u2', 'expo', TOKEN, { tenantId: T1, installSecret: SECRET });
    expect(await owners(h)).toEqual(['u2']);
  });

  it('stores a hash, shows neither the secret nor the hash, and refuses a short secret', async () => {
    const h = await setup();
    const sub = await h.notify.subscriptions.subscribe('u1', 'expo', TOKEN, { tenantId: T1, installSecret: SECRET });
    const [row] = await h.db.select().from(subscriptions);
    expect(row!.installHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.installHash).not.toBe(SECRET);
    const shown = JSON.stringify([sub, await h.notify.subscriptions.list('u1')]);
    expect(shown).not.toContain(SECRET);
    expect(shown).not.toContain(row!.installHash);
    await expect(h.notify.subscriptions.subscribe('u1', 'expo', TOKEN, { installSecret: 'short' })).rejects.toMatchObject({ code: 'notify.subscription.invalid' });
  });
});

// The push receipts: a token that the push service reports as gone after the send is deleted once.
import { type App, z } from '@launchwrighthq/kernel';
import { outboxEvents } from '@launchwrighthq/queue';
import { asc, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { defineNotification, deliveries, ExpoChannel, subscriptions } from '../../../src/index.mts';
import { FakeRecipientResolver } from '../../../src/testing/index.mts';
import { type NotifyApp, notifyApp } from '../../support/notify-app.mts';
import { type Recorded, recorded } from '../../support/recorded.mts';

const NOW = new Date('2026-12-01T12:00:00Z');
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000);
// The ticket ids of the `receipts` fixture. NOT_READY has no receipt in it.
const OK = '0198a3b4-7c2e-7a51-9d0e-000000000001';
const GONE = '0198a3b4-7c2e-7a51-9d0e-000000000002';
const TOO_BIG = '0198a3b4-7c2e-7a51-9d0e-000000000003';
const NOT_READY = '0198a3b4-7c2e-7a51-9d0e-000000000004';

const alert = defineNotification({
  type: 'device.alert',
  schema: z.object({}),
  channels: { expo: () => ({ text: 'Alert' }) },
  defaults: {},
  digestible: false,
});

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
});

async function setup(): Promise<NotifyApp & { expo: Recorded }> {
  const expo = recorded('expo');
  const h = await notifyApp({ types: [], resolver: new FakeRecipientResolver() });
  current = h.app;
  h.notify.channels.extend('expo', () => new ExpoChannel({ accessToken: 'expo-access' }, { fetch: expo.fetch }));
  h.notify.register(alert);
  return { ...h, expo };
}

const savedAt = (h: NotifyApp, userId: string, at: Date) => h.db.update(subscriptions).set({ savedAt: at }).where(eq(subscriptions.userId, userId));

/** A sent row of `userId` whose push ticket is `ticket`, with the subscription of the token. */
async function sent(h: NotifyApp, userId: string, ticket: string, at: Date): Promise<void> {
  await h.notify.subscriptions.subscribe(userId, 'expo', `ExponentPushToken[${userId}]`);
  await savedAt(h, userId, new Date(at.getTime() - 60_000));
  await h.db.insert(deliveries).values({
    source: `request:${userId}`,
    type: alert.type,
    userId,
    channel: 'expo',
    address: `ExponentPushToken[${userId}]`,
    locale: 'en',
    payload: {},
    state: 'sent',
    sentAt: at,
    availableAt: new Date(at.getTime() + 300_000),
    providerId: ticket,
  });
}

const idsOf = (body: string) => (JSON.parse(body) as { ids: string[] }).ids.sort();

describe('NotifyService.readReceipts', () => {
  it('deletes the token of DeviceNotRegistered, notes other errors, and asks again for a receipt that is not ready', async () => {
    const h = await setup();
    await sent(h, 'u1', OK, minutesAgo(30));
    await sent(h, 'u2', GONE, minutesAgo(30));
    await sent(h, 'u3', TOO_BIG, minutesAgo(30));
    await sent(h, 'u4', NOT_READY, minutesAgo(30));
    h.expo.next('receipts');
    expect(await h.notify.readReceipts(NOW)).toEqual({ read: 3, gone: 1 });
    expect(h.expo.requests[0]).toMatchObject({ url: 'https://exp.host/--/api/v2/push/getReceipts', method: 'POST' });
    expect(h.expo.requests[0]!.headers.authorization).toBe('Bearer expo-access');
    expect(idsOf(h.expo.requests[0]!.body)).toEqual([OK, GONE, TOO_BIG, NOT_READY]);
    const rows = await h.db.select().from(deliveries).orderBy(asc(deliveries.userId));
    expect(rows.map((r) => [r.state, r.receiptAt !== null, r.lastError])).toEqual([
      ['sent', true, null],
      ['sent', true, 'receipt DeviceNotRegistered'],
      ['sent', true, 'receipt MessageTooBig'],
      ['sent', false, null],
    ]);
    expect(await h.notify.subscriptions.list('u2')).toEqual([]);
    expect(await h.notify.subscriptions.list('u3')).toHaveLength(1);
    const events = await h.db.select().from(outboxEvents).where(eq(outboxEvents.name, 'notify.address_gone'));
    expect(events.map((e) => e.payload)).toEqual([{ userId: 'u2', channel: 'expo', deliveryId: rows[1]!.id }]);
    h.expo.next('receipts');
    expect(await h.notify.readReceipts(NOW)).toEqual({ read: 0, gone: 0 });
    expect(idsOf(h.expo.requests[1]!.body)).toEqual([NOT_READY]);
  });

  it('keeps a token that the app saved again after the send, and sends no event', async () => {
    const h = await setup();
    await sent(h, 'u2', GONE, minutesAgo(30));
    await savedAt(h, 'u2', minutesAgo(10));
    h.expo.next('receipts');
    expect(await h.notify.readReceipts(NOW)).toMatchObject({ read: 1 });
    expect(await h.notify.subscriptions.list('u2')).toHaveLength(1);
    expect(await h.db.select().from(outboxEvents).where(eq(outboxEvents.name, 'notify.address_gone'))).toEqual([]);
  });

  it('moves the saved time with each save of the device', async () => {
    const h = await setup();
    await h.notify.subscriptions.subscribe('u1', 'expo', 'ExponentPushToken[u1]');
    await savedAt(h, 'u1', minutesAgo(30));
    await h.notify.subscriptions.subscribe('u1', 'expo', 'ExponentPushToken[u1]');
    const [row] = await h.db.select().from(subscriptions);
    expect(row!.savedAt!.getTime()).toBeGreaterThan(minutesAgo(30).getTime());
  });

  it('writes the outcome once when two replicas read one receipt', async () => {
    const h = await setup();
    await sent(h, 'u2', GONE, minutesAgo(30));
    h.expo.next('receipts');
    h.expo.next('receipts');
    const runs = await Promise.all([h.notify.readReceipts(NOW), h.notify.readReceipts(NOW)]);
    expect(runs.map((r) => r.gone).sort()).toEqual([0, 1]);
    expect(await h.db.select().from(outboxEvents).where(eq(outboxEvents.name, 'notify.address_gone'))).toHaveLength(1);
  });

  it('leaves a fresh send, a send past the receipt lifetime and a failed read alone', async () => {
    const h = await setup();
    await sent(h, 'u1', OK, minutesAgo(5));
    await sent(h, 'u2', GONE, minutesAgo(25 * 60));
    expect(await h.notify.readReceipts(NOW)).toEqual({ read: 0, gone: 0 });
    expect(h.expo.requests).toEqual([]);
    await sent(h, 'u3', TOO_BIG, minutesAgo(30));
    h.expo.next('serverError');
    expect(await h.notify.readReceipts(NOW)).toEqual({ read: 0, gone: 0 });
    expect((await h.db.select().from(deliveries)).every((r) => r.receiptAt === null)).toBe(true);
  });
});

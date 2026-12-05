import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { outboxEvents } from '@launchwrighthq/queue';
import { asc, like } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { defineNotification, noAddresses } from '../../src/index.mts';
import { type NotifyApp, notifyApp } from '../support/notify-app.mts';

const paid = defineNotification({
  type: 'billing.invoice_paid',
  schema: z.object({ invoiceId: z.string() }),
  channels: { telegram: (p) => ({ text: `Invoice ${p.invoiceId} paid` }) },
  defaults: { telegram: 'instant' },
  digestible: false,
});

let h: NotifyApp | undefined;
afterEach(async () => {
  await h?.app.shutdown();
  h = undefined;
});

// The notify event rows of the outbox, oldest first.
async function written(app: NotifyApp): Promise<Array<[string, unknown]>> {
  const rows = await app.db.select().from(outboxEvents).where(like(outboxEvents.name, 'notify.%')).orderBy(asc(outboxEvents.occurredAt), asc(outboxEvents.id));
  return rows.map((r) => [r.name, r.payload]);
}

describe('notify events', () => {
  it('writes one event per preference, quiet window and mute change', async () => {
    h = await notifyApp({ types: [paid], resolver: noAddresses });
    const n = h.notify;
    await n.preferences.set('u1', null, paid.type, 'telegram', 'off');
    await n.preferences.reset('u1', null, paid.type, 'telegram');
    await n.preferences.reset('u1', null, paid.type, 'telegram');
    await n.quiet.set('u1', { timezone: 'UTC', start: '22:00', end: '07:00' });
    await n.quiet.clear('u1');
    const mute = await n.mutes.add('u1', paid.type, { subject: 'inv-1' });
    await n.mutes.remove('u1', mute.id);
    await n.mutes.remove('u1', mute.id);
    const mutePayload = { muteId: mute.id, userId: 'u1', type: paid.type, subject: 'inv-1', until: null };
    expect(await written(h)).toEqual([
      ['notify.preference_changed', { userId: 'u1', tenantId: DEFAULT_TENANT_ID, type: paid.type, channel: 'telegram', mode: 'off' }],
      ['notify.preference_changed', { userId: 'u1', tenantId: DEFAULT_TENANT_ID, type: paid.type, channel: 'telegram', mode: null }],
      ['notify.quiet_window_changed', { userId: 'u1', window: { timezone: 'UTC', start: '22:00', end: '07:00' } }],
      ['notify.quiet_window_changed', { userId: 'u1', window: null }],
      ['notify.mute_saved', mutePayload],
      ['notify.mute_removed', mutePayload],
    ]);
  });

  it('writes a subscription event without the device address', async () => {
    h = await notifyApp({ types: [paid], resolver: noAddresses });
    const sub = await h.notify.subscriptions.subscribe('u1', 'expo', 'ExponentPushToken[abc]');
    await h.notify.subscriptions.unsubscribe('expo', 'ExponentPushToken[abc]');
    const payload = { subscriptionId: sub.id, userId: 'u1', visitorId: null, tenantId: null, channel: 'expo' };
    expect(await written(h)).toEqual([
      ['notify.subscription_saved', payload],
      ['notify.subscription_removed', payload],
    ]);
  });
});

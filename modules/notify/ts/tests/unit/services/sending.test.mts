// The send budget counts the rows that another send claimed and has not finished yet.
import { type App, z } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { defineNotification, deliveries } from '../../../src/index.mts';
import { FakeRecipientResolver } from '../../../src/testing/index.mts';
import { notifyApp } from '../../support/notify-app.mts';

const code = defineNotification({
  type: 'auth.sign_in_code',
  schema: z.object({ code: z.string() }),
  channels: { telegram: (p) => ({ text: `Code ${p.code}` }) },
  defaults: { telegram: 'instant' },
  digestible: false,
});

const NOW = new Date('2026-11-13T12:00:00.000Z');
const LIMIT = 1;
const WINDOW_MS = 60_000;

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
});

/** A pending telegram row of `u1`, due at `NOW`. `claimedAt` marks it claimed by a send in flight. */
const row = (address: string, claimedAt: Date | null = null) => ({
  source: `request:${address}`,
  type: code.type,
  userId: 'u1',
  channel: 'telegram',
  address,
  locale: 'en',
  payload: { code: address },
  availableAt: NOW,
  sentAt: claimedAt,
  createdAt: NOW,
});

describe('NotifyService.deliver', () => {
  it('defers a send while a claimed send fills the budget', async () => {
    const t = await notifyApp({ types: [code], resolver: new FakeRecipientResolver([]), notify: { budget: { limit: LIMIT, windowMs: WINDOW_MS } } });
    current = t.app;
    await t.db.insert(deliveries).values(row('1001', NOW));
    const [second] = await t.db.insert(deliveries).values(row('1002')).returning();
    expect(await t.notify.deliver(second!.id, 0, NOW)).toBe('deferred');
    expect(t.tg.sent).toEqual([]);
    const [moved] = await t.db.select().from(deliveries).where(eq(deliveries.id, second!.id));
    expect(moved!.availableAt).toEqual(new Date(NOW.getTime() + WINDOW_MS));
  });

  it('claims the budget before the send and keeps the send time', async () => {
    const t = await notifyApp({ types: [code], resolver: new FakeRecipientResolver([]), notify: { budget: { limit: LIMIT, windowMs: WINDOW_MS } } });
    current = t.app;
    const [first] = await t.db.insert(deliveries).values(row('1001')).returning();
    expect(await t.notify.deliver(first!.id, 0, NOW)).toBe('sent');
    const [sent] = await t.db.select().from(deliveries).where(eq(deliveries.id, first!.id));
    expect([sent!.state, sent!.sentAt]).toEqual(['sent', NOW]);
  });
});

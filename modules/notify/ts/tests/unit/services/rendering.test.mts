// A renderer that gives null: the row ends `skipped`, and no send, cap slot, rate or retention rule
// counts it as a message.
import { type App, z } from '@launchwrighthq/kernel';
import { QUEUE } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { defineNotification, deliveries, DIGEST_TYPE } from '../../../src/index.mts';
import { FakeRecipientResolver } from '../../../src/testing/index.mts';
import { type NotifyApp, notifyApp } from '../../support/notify-app.mts';

const live = new Set<string>();

const cart = defineNotification({
  type: 'shop.cart_reminder',
  schema: z.object({ cartId: z.string() }),
  channels: { telegram: (p) => (live.has(p.cartId) ? { text: `Cart ${p.cartId}` } : null) },
  defaults: {},
  digestible: true,
  dedupSubject: (p) => p.cartId,
  source: 'auto',
  sendWindow: false,
});

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
  live.clear();
});

async function setup(): Promise<NotifyApp & { pump(): Promise<void> }> {
  const h = await notifyApp({
    types: [cart],
    resolver: new FakeRecipientResolver([{ userId: 'u1', addresses: { telegram: ['1001'] } }]),
    notify: { cap: { maxPerDay: 1, minGapHours: 0 } },
  });
  current = h.app;
  const worker = h.app.get(QUEUE).worker({ scheduler: false });
  return {
    ...h,
    async pump() {
      for (let i = 0; i < 20 && (await worker.runOnce()) > 0; i++);
    },
  };
}

describe('a renderer that gives null', () => {
  it('ends the row skipped, sends nothing, and gives back the send budget', async () => {
    const h = await setup();
    await h.notify.notify(cart, { cartId: 'gone' }, ['u1']);
    await h.pump();
    const [row] = await h.db.select().from(deliveries);
    expect(row).toMatchObject({ state: 'skipped', sentAt: null, attempts: 0, lastError: null });
    expect(h.tg.sent).toEqual([]);
  });

  it('leaves a skipped row out of the cap and the rates', async () => {
    const h = await setup();
    await h.notify.notify(cart, { cartId: 'gone' }, ['u1']);
    await h.pump();
    live.add('here');
    await h.notify.notify(cart, { cartId: 'here' }, ['u1']);
    await h.pump();
    expect(h.tg.sent.map((d) => d.message.text)).toEqual(['Cart here']);
    const period = { from: new Date(0), to: new Date(Date.now() + 60_000) };
    expect(await h.notify.rates(period)).toMatchObject([{ type: 'shop.cart_reminder', sent: 1 }]);
    expect(await h.notify.figures(period)).toMatchObject({ sent: 1, failed: 0 });
  });

  it('prunes an old skipped row', async () => {
    const h = await setup();
    const old = new Date('2026-01-01T00:00:00Z');
    await h.db.insert(deliveries).values({
      source: 'request:x',
      type: cart.type,
      userId: 'u1',
      channel: 'telegram',
      address: '1',
      locale: 'en',
      payload: {},
      availableAt: old,
      createdAt: old,
      state: 'skipped',
    });
    expect(await h.notify.prune(new Date('2026-12-01T00:00:00Z'))).toMatchObject({ deliveries: 1 });
  });

  it('leaves a null item out of a digest, and skips a digest with no item left', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', null, cart.type, 'telegram', 'hourly');
    live.add('a');
    for (const cartId of ['a', 'b']) await h.notify.notify(cart, { cartId }, ['u1']);
    await h.pump();
    const later = new Date(Date.now() + 2 * 3_600_000);
    await h.notify.sweep('hourly', later);
    const [digest] = await h.db.select().from(deliveries).where(eq(deliveries.type, DIGEST_TYPE));
    expect(await h.notify.deliver(digest!.id, 0, later)).toBe('sent');
    expect(h.tg.last().message).toMatchObject({ title: '1 new notification', text: 'Cart a' });

    await h.notify.notify(cart, { cartId: 'c' }, ['u1']);
    await h.pump();
    const next = new Date(later.getTime() + 2 * 3_600_000);
    await h.notify.sweep('hourly', next);
    const [empty] = await h.db.select().from(deliveries).where(eq(deliveries.state, 'pending'));
    expect(await h.notify.deliver(empty!.id, 0, next)).toBe('skipped');
    expect((await h.db.select().from(deliveries).where(eq(deliveries.id, empty!.id)))[0]).toMatchObject({ state: 'skipped' });
    expect(h.tg.sent).toHaveLength(1);
  });
});

// The subject of a conversion, and the channel filter of one `notify()` call.
import { type App, z } from '@launchwrighthq/kernel';
import { QUEUE } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { defineNotification, deliveries } from '../../../src/index.mts';
import { FakeRecipientResolver } from '../../../src/testing/index.mts';
import { type NotifyApp, notifyApp } from '../../support/notify-app.mts';

const cart = defineNotification({
  type: 'shop.cart_reminder',
  schema: z.object({ cartId: z.string() }),
  channels: { telegram: (p) => ({ text: `Cart ${p.cartId}` }), 'in-app': (p) => ({ text: `Cart ${p.cartId}` }) },
  defaults: {},
  digestible: false,
  conversion: { event: 'purchase', subject: (p) => p.cartId },
});

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
});

async function setup(): Promise<NotifyApp & { pump(): Promise<void> }> {
  const h = await notifyApp({ types: [cart], resolver: new FakeRecipientResolver([{ userId: 'u1', addresses: { telegram: ['1001'] } }]) });
  current = h.app;
  const worker = h.app.get(QUEUE).worker({ scheduler: false });
  return {
    ...h,
    async pump() {
      for (let i = 0; i < 20 && (await worker.runOnce()) > 0; i++);
    },
  };
}

const converted = async (h: NotifyApp) => (await h.db.select().from(deliveries)).filter((r) => r.convertedAt !== null).map((r) => r.conversionSubject);

describe('NotifyService.convert with a subject', () => {
  it('marks the delivery about that subject and not the newest one', async () => {
    const h = await setup();
    for (const cartId of ['c1', 'c2']) {
      await h.notify.notify(cart, { cartId }, ['u1'], { channels: ['telegram'] });
      await h.pump();
    }
    expect(await h.notify.convert('u1', 'purchase', undefined, { subject: 'c1' })).toBe(true);
    expect(await converted(h)).toEqual(['c1']);
    expect(await h.notify.convert('u1', 'purchase', undefined, { subject: 'c1' })).toBe(false);
    expect(await h.notify.convert('u1', 'purchase', undefined, { subject: 'c9' })).toBe(false);
    expect(await h.notify.convert('u1', 'purchase')).toBe(true);
    expect((await converted(h)).sort()).toEqual(['c1', 'c2']);
  });

  it('stores the subject on the rows of a campaign page', async () => {
    const h = await setup();
    await h.notify.campaigns.enqueue({
      campaignId: '0190f0f0-0000-7000-8000-0000000000c1',
      tenantId: null,
      type: cart.type,
      channels: ['telegram'],
      recipients: [{ userId: 'u1', payload: { cartId: 'c7' } }],
    });
    expect((await h.db.select().from(deliveries)).map((r) => r.conversionSubject)).toEqual(['c7']);
  });
});

describe('NotifyService.notify with channels', () => {
  it('sends on the named channels only', async () => {
    const h = await setup();
    await h.notify.notify(cart, { cartId: 'c1' }, ['u1'], { channels: ['in-app'] });
    await h.pump();
    expect((await h.db.select().from(deliveries)).map((r) => r.channel)).toEqual(['in-app']);
    await h.notify.notify(cart, { cartId: 'c2' }, ['u1']);
    await h.pump();
    expect(await h.db.select().from(deliveries)).toHaveLength(3);
  });

  it('refuses a channel that the type does not have, and an empty list', async () => {
    const h = await setup();
    await expect(h.notify.notify(cart, { cartId: 'c1' }, ['u1'], { channels: ['fax'] })).rejects.toMatchObject({ code: 'notify.channels.invalid', context: { channel: 'fax' } });
    await expect(h.notify.notify(cart, { cartId: 'c1' }, ['u1'], { channels: [] })).rejects.toMatchObject({ code: 'notify.channels.invalid' });
  });
});

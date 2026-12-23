// The switches of `Preferences`: type `*` covers every type of one channel, and channel `*` every
// channel of one type, also one that a later release adds.
import { type App, z } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { type AnyNotification, defineNotification, preferences } from '../../../src/index.mts';
import { FakeRecipientResolver } from '../../../src/testing/index.mts';
import { type NotifyApp, notifyApp } from '../../support/notify-app.mts';

const typeNamed = (name: string): AnyNotification =>
  defineNotification({
    type: name,
    schema: z.object({}),
    channels: { telegram: () => ({ text: name }), 'in-app': () => ({ text: name }) },
    defaults: {},
    digestible: false,
  });

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const T2 = '0190f0f0-0000-7000-8000-000000000002';

let current: App | undefined;
afterEach(async () => {
  await current?.shutdown();
  current = undefined;
});

async function setup(): Promise<NotifyApp> {
  const resolver = new FakeRecipientResolver([{ userId: 'u1', addresses: { telegram: ['1001'] } }]);
  const h = await notifyApp({ types: [typeNamed('shop.sale'), typeNamed('shop.tip')], resolver });
  current = h.app;
  return h;
}

let request = 0;
const route = (h: NotifyApp, type: string, tenantId: string | null = T1) => {
  request += 1;
  return h.notify.route({ requestId: `r-${request}`, type, payload: {}, recipients: [{ userId: 'u1' }] }, tenantId);
};

const modesOf = async (h: NotifyApp) => Object.fromEntries((await h.notify.preferences.matrix('u1', T1)).map((c) => [`${c.type}/${c.channel}`, c.mode]));

describe('Preferences switches', () => {
  it('switches off every type of a channel in one tenant, also a type registered later', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', T1, '*', 'telegram', 'off');
    h.notify.register(typeNamed('shop.later'));
    expect(await route(h, 'shop.sale')).toMatchObject({ queued: 1, off: 1 });
    expect(await route(h, 'shop.later')).toMatchObject({ queued: 1, off: 1 });
    expect(await route(h, 'shop.sale', T2)).toMatchObject({ queued: 2, off: 0 });
    expect(await modesOf(h)).toMatchObject({ 'shop.sale/telegram': 'off', 'shop.later/telegram': 'off', 'shop.sale/in-app': 'instant' });
    expect(await h.notify.preferences.switches('u1', T1)).toEqual([{ type: '*', channel: 'telegram', mode: 'off' }]);
    await h.notify.preferences.reset('u1', T1, '*', 'telegram');
    expect(await route(h, 'shop.sale')).toMatchObject({ queued: 2, off: 0 });
  });

  it('switches off every channel of a type', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', T1, 'shop.sale', '*', 'off');
    expect(await route(h, 'shop.sale')).toMatchObject({ queued: 0, off: 2 });
    expect(await route(h, 'shop.tip')).toMatchObject({ queued: 2, off: 0 });
    expect(await modesOf(h)).toMatchObject({ 'shop.sale/telegram': 'off', 'shop.sale/in-app': 'off', 'shop.tip/telegram': 'instant' });
  });

  it('lets a switch replace the cells it covers, and a later cell win over the switch', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', T1, 'shop.sale', 'telegram', 'instant');
    await h.notify.preferences.set('u1', T1, '*', 'telegram', 'off');
    expect(await modesOf(h)).toMatchObject({ 'shop.sale/telegram': 'off' });
    await h.notify.preferences.set('u1', T1, 'shop.sale', 'telegram', 'daily');
    expect(await modesOf(h)).toMatchObject({ 'shop.sale/telegram': 'daily', 'shop.tip/telegram': 'off' });
  });

  it('keeps an unsubscribe from one type when a switch of the channel comes and goes', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', T1, 'shop.sale', 'telegram', 'off');
    await h.notify.preferences.set('u1', T1, '*', 'telegram', 'off');
    await h.notify.preferences.set('u1', T1, '*', 'telegram', 'instant');
    expect(await modesOf(h)).toMatchObject({ 'shop.sale/telegram': 'off', 'shop.tip/telegram': 'instant' });
    await h.notify.preferences.set('u1', T1, 'shop.sale', '*', 'instant');
    await h.notify.preferences.reset('u1', T1, '*', 'telegram');
    expect(await modesOf(h)).toMatchObject({ 'shop.sale/telegram': 'off', 'shop.sale/in-app': 'instant' });
  });

  it('keeps a cell off when one of its two switches is off', async () => {
    const h = await setup();
    await h.notify.preferences.set('u1', T1, '*', 'telegram', 'off');
    await h.notify.preferences.set('u1', T1, 'shop.sale', '*', 'instant');
    expect(await modesOf(h)).toMatchObject({ 'shop.sale/telegram': 'off', 'shop.sale/in-app': 'instant' });
    expect(await route(h, 'shop.sale')).toMatchObject({ queued: 1, off: 1 });
  });

  it('refuses a channel that no type has, both wildcards at once, and an unknown type', async () => {
    const h = await setup();
    await expect(h.notify.preferences.set('u1', T1, '*', 'fax', 'off')).rejects.toMatchObject({ code: 'notify.preference.channel' });
    await expect(h.notify.preferences.set('u1', T1, '*', '*', 'off')).rejects.toMatchObject({ code: 'notify.preference.channel' });
    await expect(h.notify.preferences.set('u1', T1, 'shop.none', '*', 'off')).rejects.toMatchObject({ code: 'notify.type.unknown' });
    expect(await h.db.select().from(preferences)).toEqual([]);
  });
});

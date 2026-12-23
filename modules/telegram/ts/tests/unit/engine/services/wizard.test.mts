// The wizard: pure reduce and render, and the same wizard run through the router.
import { describe, expect, it, vi } from 'vitest';
import { BotApi } from '../../../../src/engine/services/api.mts';
import { defineFeature } from '../../../../src/engine/services/feature.mts';
import { defineWizard, runWizard, WIZARD_KEY_LABEL, type WizardDef, wizardSignature } from '../../../../src/engine/services/wizard.mts';
import { makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { BOT_A, harness, type HarnessOptions } from '../../../support/harness.mts';
import { recordingLogger } from '../../../support/recording-logger.mts';

type Keyboard = Array<Array<{ text: string; callback_data: string }>>;

function keyboardOf(call: Record<string, unknown> | undefined): Keyboard {
  return (call?.reply_markup as { inline_keyboard: Keyboard }).inline_keyboard;
}

/** The callback data of the button with this text in the last message or edit. */
function dataOf(h: ReturnType<typeof harness>, text: string): string {
  const last = [...h.api.calls].reverse().find((c) => (c.method === 'sendMessage' || c.method === 'editMessageText') && c.params.reply_markup !== undefined);
  const found = keyboardOf(last?.params)
    .flat()
    .find((b) => b.text === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found.callback_data;
}

/** A wizard button that the test signs with the bot's real key, as a forger with the key could. */
function signedData(action: string, args: string[] = []): string {
  const key = new BotApi({ token: BOT_A.token }).deriveKey(WIZARD_KEY_LABEL);
  return ['wz:order', wizardSignature(key, TEST_USER.id, 'order', action, args), action, ...args].join(':');
}

interface Order {
  step: 'size' | 'name' | 'confirm';
  size?: string | undefined;
  name?: string;
}

const order = defineWizard<Order>({
  id: 'order',
  start: () => ({ step: 'size' }),
  reduce(state, event) {
    if (state.step === 'size' && event.type === 'action' && event.action === 'size') return { state: { ...state, step: 'name', size: event.args[0] } };
    if (state.step === 'name' && event.type === 'text') return { state: { ...state, step: 'confirm', name: event.text.trim() } };
    if (state.step === 'confirm' && event.type === 'action' && event.action === 'ok') return { done: state };
    return { state };
  },
  render(state, t) {
    if (state.step === 'size') return { text: t('pick.size'), buttons: [[{ text: 'S', action: 'size', args: ['s'] }, { text: 'L', action: 'size', args: ['l'] }]] };
    if (state.step === 'name') return { text: `size ${state.size}, your name?`, back: true };
    return { text: `${state.name}, size ${state.size}?`, buttons: [[{ text: 'OK', action: 'ok' }]], back: true };
  },
  finish: (state) => `Ordered ${state.size} for ${state.name}.`,
});

describe('wizard (pure)', () => {
  it('reduces events and renders each state with no I/O', () => {
    const out = runWizard(order, undefined, [
      { type: 'action', action: 'size', args: ['l'] },
      { type: 'text', text: ' Ada ' },
      { type: 'action', action: 'ok', args: [] },
    ]);
    expect(out.views.map((v) => v.text)).toEqual(['pick.size', 'size l, your name?', 'Ada, size l?']);
    expect(out.done).toEqual({ step: 'confirm', size: 'l', name: 'Ada' });
  });

  it('goes back one step and cancels', () => {
    const back = runWizard(order, undefined, [
      { type: 'action', action: 'size', args: ['s'] },
      { type: 'action', action: 'back', args: [] },
    ]);
    expect(back.state).toEqual({ step: 'size' });
    expect(runWizard(order, undefined, [{ type: 'action', action: 'cancel', args: [] }]).canceled).toBe(true);
  });

  it('refuses an id outside the grammar', () => {
    expect(() => defineWizard({ ...order, id: 'Bad Id' })).toThrow(/Wizard id/);
  });
});

describe('wizard (through the router)', () => {
  it('starts, takes a tap and text, and finishes with the finish text', async () => {
    const feature = defineFeature({ name: 'shop', wizards: [order], commands: { order: (ctx) => ctx.startWizard('order') } });
    const h = harness({ features: [feature], dict: { en: { 'pick.size': 'Pick a size' } } });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('order'));
    const first = h.api.callsOf('sendMessage').at(-1)!;
    expect(first.text).toBe('Pick a size');
    const rows = keyboardOf(first);
    expect(rows[0]?.map((b) => b.callback_data)).toEqual([expect.stringMatching(/^wz:order:[A-Za-z0-9_-]{16}:size:s$/), expect.stringMatching(/^wz:order:[A-Za-z0-9_-]{16}:size:l$/)]);
    expect(rows[1]?.map((b) => b.text)).toEqual(['Cancel']);

    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, 'L'), { messageId: 1001 }));
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ message_id: 1001, text: 'size l, your name?' });

    await h.runtime.process(bot, makeUpdate.message('Ada'));
    const confirm = h.api.callsOf('sendMessage').at(-1)!;
    expect(confirm.text).toBe('Ada, size l?');
    // The old message lost its buttons.
    expect(h.api.callsOf('editMessageReplyMarkup').at(-1)).toMatchObject({ message_id: 1001 });

    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, 'OK'), { messageId: 1002 }));
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'Ordered l for Ada.' });
    // The session is gone: text now goes to nobody.
    const before = h.api.calls.length;
    await h.runtime.process(bot, makeUpdate.message('again'));
    expect(h.api.calls.length).toBe(before);
  });

  it('answers a tap on a wizard that is not running with the expired text', async () => {
    const feature = defineFeature({ name: 'shop', wizards: [order] });
    const h = harness({ features: [feature] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.callback(signedData('size', ['s'])));
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'This button is no longer active.' });
  });
});

describe('wizard (security)', () => {
  const EXPIRED = { text: 'This button is no longer active.' };

  async function started(feature = defineFeature({ name: 'shop', wizards: [order], commands: { order: (ctx) => ctx.startWizard('order') } })) {
    const h = harness({ features: [feature] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('order'));
    const session = () => h.sessions.get(`s:${BOT_A.id}:${TEST_USER.id}:${TEST_USER.id}:wizard`);
    return { h, bot, session };
  }

  it('refuses a step when the actor lost the access of the feature, and clears the session', async () => {
    let open = true;
    const feature = defineFeature({ name: 'shop', access: { test: () => open }, wizards: [order], commands: { order: (ctx) => ctx.startWizard('order') } });
    const { h, bot, session } = await started(feature);
    const tap = dataOf(h, 'S');
    open = false;
    await h.runtime.process(bot, makeUpdate.callback(tap, { messageId: 1001 }));
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'You cannot do this.', show_alert: true });
    expect(h.api.callsOf('editMessageText')).toHaveLength(0);
    expect(await session()).toBeUndefined();
  });

  it('refuses a text step by the rule of the wizard, with the denied reply', async () => {
    let open = true;
    const guarded = defineWizard<Order>({ ...order, access: { test: () => open } });
    const feature = defineFeature({ name: 'shop', wizards: [guarded], commands: { order: (ctx) => ctx.startWizard('order') } });
    const { h, bot, session } = await started(feature);
    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, 'S'), { messageId: 1001 }));
    open = false;
    await h.runtime.process(bot, makeUpdate.message('Ada'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'You cannot do this.' });
    expect(await session()).toBeUndefined();
  });

  it('refuses to start a wizard that the actor may not use', async () => {
    const guarded = defineWizard<Order>({ ...order, access: 'admin' });
    const feature = defineFeature({ name: 'shop', wizards: [guarded], commands: { order: (ctx) => ctx.startWizard('order') } });
    const { h, session } = await started(feature);
    expect(h.api.callsOf('sendMessage')).toEqual([expect.objectContaining({ text: 'You cannot do this.' })]);
    expect(await session()).toBeUndefined();
  });

  it('refuses a validly signed action that the message does not offer', async () => {
    const { h, bot, session } = await started();
    const before = await session();
    await h.runtime.process(bot, makeUpdate.callback(signedData('ok'), { messageId: 1001 }));
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject(EXPIRED);
    expect(h.api.callsOf('editMessageText')).toHaveLength(0);
    expect(await session()).toEqual(before);
  });

  it('refuses back when the view shows no back button', async () => {
    const { h, bot, session } = await started();
    const before = await session();
    await h.runtime.process(bot, makeUpdate.callback(signedData('back'), { messageId: 1001 }));
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject(EXPIRED);
    expect(await session()).toEqual(before);
    // After one step the view shows back, and the same tap works.
    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, 'S'), { messageId: 1001 }));
    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, '« Back'), { messageId: 1001 }));
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'pick.size' });
  });

  it('refuses a tampered signature, swapped arguments, and a tap on another message', async () => {
    const { h, bot, session } = await started();
    const before = await session();
    const real = dataOf(h, 'S');
    const [ns, id, sig = '', ...rest] = real.split(':');
    const flipped = `${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`;
    for (const data of [[ns, id, flipped, ...rest].join(':'), [ns, id, sig, 'size', 'l'].join(':'), [ns, id, ...rest].join(':')]) {
      await h.runtime.process(bot, makeUpdate.callback(data, { messageId: 1001 }));
      expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject(EXPIRED);
    }
    await h.runtime.process(bot, makeUpdate.callback(real, { messageId: 999 }));
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject(EXPIRED);
    expect(h.api.callsOf('editMessageText')).toHaveLength(0);
    expect(await session()).toEqual(before);
  });

  it('signs a long button through the hash ref and still verifies it', async () => {
    const long = 'x'.repeat(60);
    const wide = defineWizard<{ picked?: string | undefined }>({
      id: 'wide',
      start: () => ({}),
      reduce: (state, event) => (event.type === 'action' && event.action === 'pick' ? { done: { picked: event.args[0] } } : { state }),
      render: () => ({ text: 'pick', buttons: [[{ text: 'P', action: 'pick', args: [long] }]] }),
      finish: (state) => `picked ${state.picked?.length}`,
    });
    const feature = defineFeature({ name: 'wide', wizards: [wide], commands: { wide: (ctx) => ctx.startWizard('wide') } });
    const h = harness({ features: [feature] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('wide'));
    const data = dataOf(h, 'P');
    expect(data.startsWith('#')).toBe(true);
    await h.runtime.process(bot, makeUpdate.callback(data, { messageId: 1001 }));
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'picked 60' });
  });
});

describe('wizard (views, lookups and the end)', () => {
  interface City {
    city?: string;
    error?: boolean;
  }
  const KNOWN: Record<string, string> = { rome: 'Roma' };

  function cityWizard(over: Partial<WizardDef<City>> = {}): WizardDef<City> {
    return defineWizard<City>({
      id: 'city',
      start: () => ({}),
      resolve: async (_state, event) => (event.type === 'text' ? KNOWN[event.text] : undefined),
      reduce: (state, event) => {
        if (event.type !== 'text') return { state };
        return typeof event.resolved === 'string' ? { done: { city: event.resolved } } : { state: { error: true } };
      },
      render: (state) => ({
        text: state.city ? `<b>${state.city}</b>` : state.error ? '<i>unknown</i>' : '<b>City?</b>',
        parseMode: 'HTML',
        buttons: [[{ text: 'Skip', action: 'skip', style: 'danger' }]],
      }),
      ...over,
    });
  }

  async function started(def: WizardDef<City>, extra: Partial<HarnessOptions> = {}) {
    const other = defineFeature({ name: 'other', commands: { stop: () => undefined } });
    const h = harness({ features: [defineFeature({ name: 'cities', wizards: [def], commands: { city: (ctx) => ctx.startWizard('city') } }), other], ...extra });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('city'));
    return { h, bot, session: () => h.sessions.get(`s:${BOT_A.id}:${TEST_USER.id}:${TEST_USER.id}:wizard`) };
  }

  it('sends each view with its parse mode and button style', async () => {
    const { h, bot } = await started(cityWizard());
    const first = h.api.callsOf('sendMessage').at(-1);
    expect(first).toMatchObject({ text: '<b>City?</b>', parse_mode: 'HTML' });
    expect(keyboardOf(first)[0]).toEqual([expect.objectContaining({ text: 'Skip', style: 'danger' })]);
    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, 'Skip'), { messageId: 1001 }));
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ parse_mode: 'HTML' });
  });

  it('gives reduce the answer of an async lookup', async () => {
    const { h, bot, session } = await started(cityWizard());
    await h.runtime.process(bot, makeUpdate.message('atlantis'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: '<i>unknown</i>' });
    await h.runtime.process(bot, makeUpdate.message('rome'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: '<b>Roma</b>', parse_mode: 'HTML' });
    expect(await session()).toBeUndefined();
  });

  it('does not look up a cancel', async () => {
    let lookups = 0;
    const { h, bot } = await started(cityWizard({ resolve: () => void (lookups += 1) }));
    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, 'Cancel'), { messageId: 1001 }));
    expect(lookups).toBe(0);
    expect(h.api.callsOf('editMessageText')).toHaveLength(1);
  });

  it('does not bring back a wizard that a command ended during the lookup', async () => {
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const looking = new Promise<void>((done) => (entered = done));
    const def = cityWizard({
      resolve: () =>
        new Promise<void>((done) => {
          release = done;
          entered();
        }),
    });
    const { h, bot, session } = await started(def);
    const step = h.runtime.process(bot, makeUpdate.message('atlantis'));
    await looking;
    await h.runtime.process(bot, makeUpdate.command('stop'));
    release();
    await step;
    expect(await session()).toBeUndefined();
    expect(h.api.callsOf('sendMessage')).toHaveLength(1);
  });

  it('runs a second text on the new state when the first one moved the wizard during its lookup', async () => {
    const waiting: Array<() => void> = [];
    const def = defineWizard<string[]>({
      id: 'city',
      start: () => [],
      resolve: () => new Promise<void>((done) => waiting.push(done)),
      reduce: (state, event) => ({ state: event.type === 'text' ? [...state, event.text] : state }),
      render: (state) => ({ text: `cities: ${state.join(', ')}` }),
    });
    const h = harness({ features: [defineFeature({ name: 'cities', wizards: [def], commands: { city: (ctx) => ctx.startWizard('city') } })] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('city'));
    const both = ['rome', 'oslo'].map((text) => h.runtime.process(bot, makeUpdate.message(text)));
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[0]!();
    await both[0];
    waiting[1]!();
    await vi.waitFor(() => expect(waiting).toHaveLength(3));
    waiting[2]!();
    await both[1];
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'cities: rome, oslo' });
  });

  it('gives a photo to the message handlers, and does not step the wizard with it', async () => {
    const seen: string[] = [];
    const media = defineFeature({ name: 'media', messages: [{ priority: 1, withoutText: true, run: () => void seen.push('photo') }] });
    const h = harness({ features: [defineFeature({ name: 'cities', wizards: [cityWizard()], commands: { city: (ctx) => ctx.startWizard('city') } }), media] });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('city'));
    await h.runtime.process(bot, { update_id: 2, message: { message_id: 7, date: 1, chat: { id: TEST_USER.id, type: 'private' }, from: TEST_USER, photo: [{ file_id: 'p1' }] } });
    expect(seen).toEqual(['photo']);
    await h.runtime.process(bot, makeUpdate.message('rome'));
    expect(h.api.callsOf('sendMessage').map((c) => c.text)).toEqual(['<b>City?</b>', '<b>Roma</b>']);
  });

  it('refuses the start of a wizard and logs it', async () => {
    const log = recordingLogger();
    const { h, session } = await started(cityWizard({ access: 'admin' }), { log });
    expect(h.api.callsOf('sendMessage').map((c) => c.text)).toEqual(['You cannot do this.']);
    expect(await session()).toBeUndefined();
    expect(log.lines).toContainEqual(expect.objectContaining({ message: 'telegram.access.refused', fields: expect.objectContaining({ entry: 'wizard', name: 'city' }) }));
  });

  it('gives finish the context, and runs after once the last message is out', async () => {
    const chats: unknown[] = [];
    const def = cityWizard({
      finish: (state, _actor, ctx) => {
        chats.push(ctx?.chatId);
        return `Saved ${state.city}.`;
      },
      after: async (state, ctx) => {
        await ctx.reply(`Next steps for ${state.city}`);
      },
    });
    const { h, bot } = await started(def);
    await h.runtime.process(bot, makeUpdate.message('rome'));
    expect(chats).toEqual([TEST_USER.id]);
    expect(h.api.callsOf('sendMessage').map((c) => c.text)).toEqual(['<b>City?</b>', 'Saved Roma.', 'Next steps for Roma']);
  });

  it('refuses a step with no text when refusals are silent, and logs it', async () => {
    const log = recordingLogger();
    let open = true;
    const { h, bot, session } = await started(cityWizard({ access: { test: () => open } }), { log, refusals: 'silent' });
    open = false;
    await h.runtime.process(bot, makeUpdate.message('rome'));
    expect(h.api.callsOf('sendMessage')).toHaveLength(1);
    expect(await session()).toBeUndefined();
    expect(log.lines).toContainEqual({ level: 'info', message: 'telegram.access.refused', fields: { botId: BOT_A.id, userId: TEST_USER.id, chatId: TEST_USER.id, entry: 'wizard', name: 'city' } });
  });
});

// The offer API through the router: a tap resolves the data server-side, spends one use and runs
// the feature action. A gone or expired offer answers the notice and runs no handler. The data
// never rides the button.
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import * as pkg from '@launchwrighthq/telegram';
import * as engine from '@launchwrighthq/telegram/engine';
import { defineFeature } from '../../../../src/engine/services/feature.mts';
import { offerButton } from '../../../../src/engine/services/offer.mts';
import { makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { BOT_A, harness } from '../../../support/harness.mts';
import { recordingLogger } from '../../../support/recording-logger.mts';

type Keyboard = Array<Array<{ text: string; callback_data: string }>>;

const TTL_MS = 60_000;

/** The callback data of the button with this text in the last message or edit. */
function dataOf(h: ReturnType<typeof harness>, text: string): string {
  const last = [...h.api.calls].reverse().find((c) => (c.method === 'sendMessage' || c.method === 'editMessageText') && c.params.reply_markup !== undefined);
  const keyboard = ((last?.params.reply_markup as { inline_keyboard?: Keyboard })?.inline_keyboard ?? []) as Keyboard;
  const found = keyboard.flat().find((b) => b.text === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found.callback_data;
}

function claims(h: ReturnType<typeof harness>): number {
  return h.api.callsOf('sendMessage').filter((c) => c.text === 'Claimed pro').length;
}

const shop = defineFeature({
  name: 'shop',
  commands: {
    promo: async (ctx) => {
      const id = await ctx.offer({ data: { plan: 'pro' }, action: 'shop:claim', ttlMs: TTL_MS, uses: 1 });
      await ctx.reply('Claim your trial?', { keyboard: [[offerButton('Claim', id)]] });
    },
  },
  actions: {
    'shop:claim': async (ctx) => {
      const data = ctx.offerData as { plan: string };
      await ctx.reply(`Claimed ${data.plan}`);
    },
  },
});

async function promo(clock = fakeClock()) {
  const h = harness({ features: [shop], clock });
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, makeUpdate.command('promo'));
  return { h, bot, clock };
}

async function tap(h: ReturnType<typeof harness>, bot: Awaited<ReturnType<typeof h.registry.get>>, data: string): Promise<void> {
  await h.runtime.process(bot!, makeUpdate.callback(data, { messageId: 1001, from: TEST_USER }));
}

describe('offers (through the router)', () => {
  it('runs the claim action with the stored offer data', async () => {
    const { h, bot } = await promo();
    await tap(h, bot, dataOf(h, 'Claim'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'Claimed pro' });
  });

  it('keeps the offer data out of the callback data', async () => {
    const { h } = await promo();
    const data = dataOf(h, 'Claim');
    expect(data).toMatch(/^offer:tap:[0-9a-f]{16}$/);
    expect(data).not.toContain('pro');
  });

  it('answers the expired notice after the ttl passes', async () => {
    const { h, bot, clock } = await promo();
    const data = dataOf(h, 'Claim');
    await clock.advance(TTL_MS + 1);
    await tap(h, bot, data);
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'This offer has expired.' });
    expect(claims(h)).toBe(0);
  });

  it('refuses the tap of a user who may not run the action, and logs the action', async () => {
    const log = recordingLogger();
    const h = harness({ features: [{ ...shop, actions: { 'shop:claim': { access: 'admin', run: () => undefined } } }], log });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('promo'));
    await tap(h, bot, dataOf(h, 'Claim'));
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'You cannot do this.', show_alert: true });
    expect(log.lines).toContainEqual({ level: 'info', message: 'telegram.access.refused', fields: { botId: BOT_A.id, userId: TEST_USER.id, chatId: TEST_USER.id, entry: 'action', name: 'shop:claim' } });
  });

  it('refuses a second tap of a single use offer', async () => {
    const { h, bot } = await promo();
    const data = dataOf(h, 'Claim');
    await tap(h, bot, data);
    await tap(h, bot, data);
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'This offer has expired.' });
    expect(claims(h)).toBe(1);
  });
});

describe('offer exports', () => {
  it('exposes the offer button from the package and the engine subpath', () => {
    expect(typeof pkg.offerButton).toBe('function');
    expect(engine.offerButton).toBe(pkg.offerButton);
  });
});

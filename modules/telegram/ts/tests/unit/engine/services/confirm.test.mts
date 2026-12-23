// The confirm dialog through the router: a yes tap runs the yes action, a
// no tap runs the dismiss action, and a settled or expired dialog answers a notice. The token lives
// in the state store, never in the callback data.
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { telegramConfig } from '../../../../src/config.mts';
import { CONFIRM_TTL_MS, confirm, confirmFeature, takeConfirm } from '../../../../src/engine/services/confirm.mts';
import { defineFeature } from '../../../../src/engine/services/feature.mts';
import { makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { BOT_A, harness } from '../../../support/harness.mts';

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

function deletions(h: ReturnType<typeof harness>): number {
  return h.api.callsOf('sendMessage').filter((c) => String(c.text).startsWith('deleted')).length;
}

const danger = defineFeature({
  name: 'danger',
  commands: {
    del: async (ctx) => {
      await confirm(ctx, { text: 'Delete it?', onYes: 'danger:delete', data: { plan: 'premium' }, yesLabel: 'Yes', noLabel: 'No', ttlMs: TTL_MS });
    },
  },
  actions: {
    'danger:delete': async (ctx) => {
      const taken = await takeConfirm<{ plan: string }>(ctx);
      if (!taken.ok) return;
      await ctx.reply(`deleted ${taken.data?.plan}`);
    },
  },
});

async function open(clock = fakeClock()) {
  const h = harness({ features: [danger, confirmFeature({ dismissText: 'Cancelled' })], clock, dict: { en: { 'telegram.confirm.gone': 'This confirmation has expired.' } } });
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, makeUpdate.command('del'));
  return { h, bot, clock };
}

function tap(h: ReturnType<typeof harness>, bot: Awaited<ReturnType<typeof h.registry.get>>, data: string): Promise<void> {
  return h.runtime.process(bot!, makeUpdate.callback(data, { messageId: 1001, from: TEST_USER }));
}

describe('confirm (through the router)', () => {
  it('sends the question with its parse mode', async () => {
    const ask = defineFeature({ name: 'ask', commands: { ask: async (ctx) => void (await confirm(ctx, { text: '<b>Sure?</b>', parseMode: 'HTML', onYes: 'danger:delete' })) } });
    const h = harness({ features: [ask] });
    await h.runtime.process((await h.registry.get(BOT_A.id))!, makeUpdate.command('ask'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: '<b>Sure?</b>', parse_mode: 'HTML' });
  });

  it('runs the yes action on a yes tap', async () => {
    const { h, bot } = await open();
    await tap(h, bot, dataOf(h, 'Yes'));
    expect(h.api.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'deleted premium' });
  });

  it('runs the dismiss action on a no tap', async () => {
    const { h, bot } = await open();
    await tap(h, bot, dataOf(h, 'No'));
    expect(deletions(h)).toBe(0);
    expect(h.api.callsOf('editMessageText').at(-1)).toMatchObject({ text: 'Cancelled' });
  });

  it('keeps the confirm data out of the callback data', async () => {
    const { h } = await open();
    const yes = dataOf(h, 'Yes');
    expect(yes).toMatch(/^danger:delete:[0-9a-f]{16}$/);
    expect(yes).not.toContain('premium');
  });

  it('answers a notice on a second tap', async () => {
    const { h, bot } = await open();
    const yes = dataOf(h, 'Yes');
    await tap(h, bot, yes);
    await tap(h, bot, yes);
    expect(deletions(h)).toBe(1);
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'This confirmation has expired.' });
  });

  it('answers a notice after the ttl passes', async () => {
    const { h, bot, clock } = await open();
    const yes = dataOf(h, 'Yes');
    await clock.advance(TTL_MS + 1);
    await tap(h, bot, yes);
    expect(deletions(h)).toBe(0);
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'This confirmation has expired.' });
  });

  it('gives a dialog without its own ttl the config telegram.confirm.ttlMs', async () => {
    const cfg = telegramConfig.parse({ confirm: { ttlMs: 5_000 } });
    expect(cfg.confirm.ttlMs).not.toBe(CONFIRM_TTL_MS);
    const plain = defineFeature({
      name: 'plain',
      commands: {
        drop: async (ctx) => {
          await confirm(ctx, { text: 'Delete it?', onYes: 'danger:delete', yesLabel: 'Yes', noLabel: 'No' });
        },
      },
    });
    const clock = fakeClock();
    const h = harness({ features: [danger, plain], clock, times: { confirmTtlMs: cfg.confirm.ttlMs }, dict: { en: { 'telegram.confirm.gone': 'This confirmation has expired.' } } });
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.command('drop'));
    const yes = dataOf(h, 'Yes');
    await clock.advance(5_001);
    await tap(h, bot, yes);
    expect(deletions(h)).toBe(0);
    expect(h.api.callsOf('answerCallbackQuery').at(-1)).toMatchObject({ text: 'This confirmation has expired.' });
  });
});

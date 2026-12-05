// /setlang shows a language picker; a pick stores the locale in the state store and calls onChange.
import { describe, expect, it } from 'vitest';
import { localeKey } from '../../../src/services/locale.mts';
import { setlangFeature } from '../../../src/services/setlang.mts';
import { makeUpdate, TEST_USER } from '../../../src/testing/index.mts';
import { BOT_A, harness } from '../../support/harness.mts';

type Keyboard = Array<Array<{ text: string; callback_data: string }>>;
const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ru', label: 'Русский' },
];

/** The callback data of the button with this text in the last message with a keyboard. */
function dataOf(h: ReturnType<typeof harness>, text: string): string {
  const last = [...h.api.calls].reverse().find((c) => c.method === 'sendMessage' && c.params.reply_markup !== undefined);
  const keyboard = ((last?.params.reply_markup as { inline_keyboard?: Keyboard })?.inline_keyboard ?? []) as Keyboard;
  const found = keyboard.flat().find((b) => b.text === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found.callback_data;
}

async function setup() {
  const changes: string[] = [];
  const feature = setlangFeature({
    languages: LANGUAGES,
    onChange: (_ctx, locale) => {
      changes.push(locale);
    },
  });
  const h = harness({ features: [feature], dict: { en: { 'telegram.setlang.prompt': 'Choose a language' } } });
  const bot = (await h.registry.get(BOT_A.id))!;
  return { h, bot, changes };
}

describe('setlangFeature', () => {
  it('shows a language picker on the setlang command', async () => {
    const { h, bot } = await setup();
    await h.runtime.process(bot, makeUpdate.command('setlang'));
    const prompt = h.api.callsOf('sendMessage').at(-1) as { text: string; reply_markup: { inline_keyboard: Keyboard } };
    expect(prompt.text).toBe('Choose a language');
    expect(prompt.reply_markup.inline_keyboard.flat().map((b) => b.text)).toEqual(['English', 'Русский']);
  });

  it('stores the chosen locale and calls onChange on a pick', async () => {
    const { h, bot, changes } = await setup();
    await h.runtime.process(bot, makeUpdate.command('setlang'));
    await h.runtime.process(bot, makeUpdate.callback(dataOf(h, 'Русский'), { from: TEST_USER, messageId: 77 }));
    expect(await h.state.get(localeKey(BOT_A.id, TEST_USER.id))).toBe('ru');
    expect(changes).toEqual(['ru']);
    expect(h.api.callsOf('answerCallbackQuery')).toHaveLength(1);
  });
});

// /setlang shows a language picker; a pick stores the locale in the state store and calls onChange.
import { describe, expect, it } from 'vitest';
import { defineFeature } from '../../../src/engine/services/feature.mts';
import { LOCALE_SESSION } from '../../../src/engine/services/runtime.mts';
import type { ReaderLocaleResolver } from '../../../src/services/locale.mts';
import { localeKey } from '../../../src/services/locale.mts';
import { setlangFeature } from '../../../src/services/setlang.mts';
import { makeUpdate, TEST_USER } from '../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, harness } from '../../support/harness.mts';
import { recordingLogger } from '../../support/recording-logger.mts';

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

describe('the chosen language in the engine', () => {
  const dict = {
    en: { 'telegram.denied': 'No access.', 'telegram.menu.setlang': 'Language', 'cmd.stats': 'Stats' },
    ru: { 'telegram.denied': 'Нет доступа.', 'telegram.menu.setlang': 'Язык', 'cmd.stats': 'Статистика' },
  };
  const closed = defineFeature({
    name: 'closed',
    access: 'admin',
    commands: { stats: () => undefined },
    actions: { 'closed:open': () => undefined },
    menu: [{ command: 'stats', description: 'cmd.stats', priority: 900 }],
  });
  const languages = [...LANGUAGES, { code: 'RU', label: 'Russian' }, { code: 'xx', label: 'Unknown' }];

  async function engine(opts: { locale?: ReaderLocaleResolver } = {}) {
    const log = recordingLogger();
    const h = harness({ features: [setlangFeature({ languages }), closed], dict, log, ...opts });
    const bot = (await h.registry.get(BOT_A.id))!;
    const pick = async (label: string, from = TEST_USER) => {
      await h.runtime.process(bot, makeUpdate.command('setlang', '', { from }));
      await h.runtime.process(bot, makeUpdate.callback(dataOf(h, label), { from, messageId: 77 }));
    };
    /** The built-in text that a refused tap shows. */
    const denied = async () => {
      await h.runtime.process(bot, makeUpdate.callback('closed:open'));
      return (h.api.callsOf('answerCallbackQuery').at(-1) as { text: string }).text;
    };
    return { h, bot, log, pick, denied };
  }

  it('gives the next built-in text and the menu of the reader in the picked language', async () => {
    const { h, pick, denied } = await engine();
    expect(await denied()).toBe('No access.');
    await pick('Русский');
    expect(await denied()).toBe('Нет доступа.');
    expect(h.api.callsOf('setMyCommands')).toEqual([{ commands: [{ command: 'setlang', description: 'Язык' }], scope: { type: 'chat', chat_id: TEST_USER.id } }]);
  });

  it('matches a stored code without case, and ignores one that the app has no locale for', async () => {
    const { pick, denied } = await engine();
    await pick('Russian');
    expect(await denied()).toBe('Нет доступа.');
    await pick('Unknown');
    expect(await denied()).toBe('No access.');
  });

  it('uses the locale of the language for a code without a region, and logs a code with no locale', async () => {
    const log = recordingLogger();
    const h = harness({ features: [setlangFeature({ languages: [{ code: 'pt', label: 'Português' }, { code: 'xx', label: 'Unknown' }] })], dict: { en: {}, 'pt-BR': {} }, log });
    const bot = (await h.registry.get(BOT_A.id))!;
    const picked = async (label: string) => {
      await h.runtime.process(bot, makeUpdate.command('setlang'));
      await h.runtime.process(bot, makeUpdate.callback(dataOf(h, label), { messageId: 77 }));
      return (await h.runtime.actorOf(bot, makeUpdate.message('x'))).locale;
    };
    expect(await picked('Português')).toBe('pt-BR');
    expect(log.lines).toEqual([]);
    expect(await picked('Unknown')).toBe('en');
    expect(log.lines).toEqual([{ level: 'warn', message: 'telegram.setlang.unsupported', fields: { botId: BOT_A.id, locale: 'xx' } }]);
  });

  it('answers in the picked language when the resolver of the project throws, and logs it', async () => {
    const { h, bot, log, pick } = await engine({
      locale: () => {
        throw new Error('the database is away');
      },
    });
    await pick('Русский');
    expect((await h.runtime.actorOf(bot, makeUpdate.message('x'))).locale).toBe('ru');
    expect(log.lines.at(-1)).toMatchObject({ level: 'warn', message: 'telegram.locale.resolver_failed', fields: { error: 'the database is away' } });
  });

  it('reads the picked language before the locale session', async () => {
    const { h, bot, pick } = await engine();
    await h.sessions.set(`s:${BOT_A.id}:${TEST_USER.id}:${TEST_USER.id}:${LOCALE_SESSION}`, 'en', 60_000);
    await pick('Русский');
    expect((await h.runtime.actorOf(bot, makeUpdate.message('x'))).locale).toBe('ru');
  });

  it('asks the resolver of the project first, with the picked language', async () => {
    const asked: unknown[] = [];
    let answer: string | undefined = 'ru';
    const { h, bot, pick } = await engine({
      locale: (input) => {
        asked.push([input.bot.id, input.userId, input.languageCode, input.chosen]);
        return answer;
      },
    });
    const locale = async () => (await h.runtime.actorOf(bot, makeUpdate.message('x', { from: { ...TEST_USER, language_code: 'en' } }))).locale;
    expect(await locale()).toBe('ru');
    expect(asked).toEqual([[BOT_A.id, TEST_USER.id, 'en', undefined]]);
    await pick('English');
    expect(await locale()).toBe('ru');
    expect(asked.at(-1)).toEqual([BOT_A.id, TEST_USER.id, 'en', 'en']);
    answer = undefined;
    expect(await locale()).toBe('en');
  });

  it('keeps the pick and logs a menu that Telegram refuses', async () => {
    const { h, log, pick, denied } = await engine();
    h.api.fail('setMyCommands', { error_code: 400, description: 'Bad Request: chat not found' });
    await pick('Русский');
    expect(await denied()).toBe('Нет доступа.');
    expect(log.lines.filter((l) => l.level === 'warn').map((l) => l.message)).toEqual(['telegram.setlang.menu_failed']);
  });

  it('keeps the picked language of a privileged user in the menu sync of a bot', async () => {
    const { h, bot, pick } = await engine();
    await pick('Русский', { ...TEST_USER, id: ADMIN_ID });
    await h.menu.sync(bot, { force: true });
    const own = h.api.callsOf('setMyCommands').filter((c) => (c.scope as { chat_id?: number } | undefined)?.chat_id === ADMIN_ID);
    expect(own).toHaveLength(2);
    for (const call of own) expect((call.commands as Array<{ description: string }>).map((c) => c.description)).toEqual(['Язык', 'Статистика']);
  });
});

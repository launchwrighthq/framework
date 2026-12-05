// The locale resolver returns the stored preference over the language_code over the app default.
import { describe, expect, it } from 'vitest';
import { FakeStateStore } from '../../../src/drivers/state/fake.mts';
import { PlainTranslator } from '../../../src/engine/services/translator.mts';
import { localeKey, resolveLocale } from '../../../src/services/locale.mts';

const translator = new PlainTranslator({ en: {}, ru: {}, es: {} });
const BOT_ID = 111111;
const USER_ID = 4242;

describe('resolveLocale', () => {
  it('returns the supported locale for the language_code when nothing is stored', async () => {
    const state = new FakeStateStore();
    expect(await resolveLocale({ state, translator }, { botId: BOT_ID, userId: USER_ID, languageCode: 'ru' })).toBe('ru');
  });

  it('returns the app default for an unknown language_code', async () => {
    const state = new FakeStateStore();
    expect(await resolveLocale({ state, translator }, { botId: BOT_ID, userId: USER_ID, languageCode: 'zz' })).toBe('en');
  });

  it('returns the stored preference over the language_code', async () => {
    const state = new FakeStateStore();
    await state.set(localeKey(BOT_ID, USER_ID), 'es');
    expect(await resolveLocale({ state, translator }, { botId: BOT_ID, userId: USER_ID, languageCode: 'ru' })).toBe('es');
  });
});

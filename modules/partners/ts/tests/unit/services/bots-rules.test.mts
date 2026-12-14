// The field rules of a partner bot request.
import { describe, expect, it } from 'vitest';
import { artPrefix, BOT_BUTTON_MAX, BOT_WELCOME_MAX, checkFace, checkUsername, editModeOf } from '../../../src/services/bots-rules.mts';

const PARTNER = '0190f0f0-0000-7000-8000-000000000001';
const base = { name: 'Night Stories', welcomeText: null, welcomeButton: null, art: null };
const codeOf = (run: () => unknown): string | null => {
  try {
    run();
    return null;
  } catch (err) {
    return (err as { code?: string }).code ?? 'no code';
  }
};

describe('checkUsername', () => {
  it('takes a Telegram bot username without the @ in any case', () => {
    expect(checkUsername(' @Night_StoriesBOT ')).toBe('Night_StoriesBOT');
  });

  it('refuses a name that does not end with bot', () => {
    expect(codeOf(() => checkUsername('night_stories'))).toBe('partners.bot.username');
  });
});

describe('checkFace', () => {
  it('refuses a name shorter than three characters', () => {
    expect(codeOf(() => checkFace({ ...base, name: 'ab' }, artPrefix(PARTNER)))).toBe('partners.bot.name');
  });

  it('refuses a welcome or a button over its length', () => {
    expect(codeOf(() => checkFace({ ...base, welcomeText: 'x'.repeat(BOT_WELCOME_MAX + 1) }, artPrefix(PARTNER)))).toBe('partners.bot.welcome');
    expect(codeOf(() => checkFace({ ...base, welcomeText: 'Hi', welcomeButton: 'x'.repeat(BOT_BUTTON_MAX + 1) }, artPrefix(PARTNER)))).toBe('partners.bot.button');
  });

  it('refuses a button without a custom welcome', () => {
    expect(codeOf(() => checkFace({ ...base, welcomeButton: 'Watch' }, artPrefix(PARTNER)))).toBe('partners.bot.button');
  });

  it('refuses an upload of another partner', () => {
    const art = { kind: 'upload' as const, key: 'partners/other/bot-art/a.png', media: 'photo' as const, bytes: 10 };
    expect(codeOf(() => checkFace({ ...base, art }, artPrefix(PARTNER)))).toBe('partners.bot.art');
  });
});

describe('editModeOf', () => {
  it.each([
    ['requested', 'direct'],
    ['rejected', 'direct'],
    ['approved', 'locked'],
    ['active', 'request'],
    ['suspended', 'request'],
    ['deleted', null],
  ])('gives a %s bot the edit mode %s', (state, mode) => {
    expect(editModeOf({ state })).toBe(mode);
  });
});

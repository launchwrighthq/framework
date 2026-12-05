// The words of a campaign: the message of the reader locale, of its language, or of the fallback.
import { describe, expect, it } from 'vitest';
import { pickMessage, wordsOfGroup, wordsSchema } from '../../../src/index.mts';
import { makeWords } from '../../../src/testing/index.mts';

const WORDS = makeWords({ en: 'Hello', de: 'Hallo', 'pt-BR': 'Olá' });

describe('pickMessage', () => {
  it('takes the exact locale, then the language, then the fallback', () => {
    expect(pickMessage(WORDS, 'pt-BR')).toEqual({ locale: 'pt-BR', message: { text: 'Olá' } });
    expect(pickMessage(WORDS, 'de-CH')).toEqual({ locale: 'de', message: { text: 'Hallo' } });
    expect(pickMessage(WORDS, 'fr')).toEqual({ locale: 'en', message: { text: 'Hello' } });
  });
});

describe('wordsOfGroup', () => {
  it('gives the words of the group, else the campaign words', () => {
    const b = makeWords({ en: 'B' });
    expect(wordsOfGroup(WORDS, { b }, 'b')).toBe(b);
    expect(wordsOfGroup(WORDS, { b }, 'a')).toBe(WORDS);
    expect(wordsOfGroup(WORDS, null, null)).toBe(WORDS);
  });
});

describe('wordsSchema', () => {
  it.each(['javascript:alert(1)', '//evil.example'])('refuses the button link %s in a message', (url) => {
    expect(wordsSchema.safeParse({ fallback: 'en', byLocale: { en: { text: 'x', action: { label: 'Go', url } } } }).success).toBe(false);
  });

  it.each(['https://example.com/a', '/a'])('accepts the button link %s in a message', (url) => {
    expect(wordsSchema.safeParse({ fallback: 'en', byLocale: { en: { text: 'x', action: { label: 'Go', url } } } }).success).toBe(true);
  });

  it('refuses words without a message for the fallback locale', () => {
    expect(wordsSchema.safeParse({ fallback: 'fr', byLocale: { en: { text: 'x' } } }).success).toBe(false);
  });
});

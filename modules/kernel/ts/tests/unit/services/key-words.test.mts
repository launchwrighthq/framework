import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { keyMatcher, keyWords, SECRET_WORDS } from '../../../src/index.mts';
import { redactLists, redactMatcher, setRedactLists } from '../../../src/services/key-words.mts';

interface Case {
  key: string;
  words: string[];
  secret: boolean;
}

const CASES = JSON.parse(readFileSync(new URL('../../../../fixtures/secret-keys.cases.json', import.meta.url), 'utf8')) as Case[];

afterEach(() => {
  setRedactLists({});
});

describe('keyWords', () => {
  it('splits each key into the words of the shared cases', () => {
    expect(CASES.map((c) => keyWords(c.key))).toEqual(CASES.map((c) => c.words));
  });
});

describe('keyMatcher', () => {
  it('finds the secret words of the shared cases', () => {
    const matches = keyMatcher(SECRET_WORDS);
    expect(CASES.map((c) => [c.key, matches(c.key)])).toEqual(CASES.map((c) => [c.key, c.secret]));
  });

  it('matches a term of two words in a row only', () => {
    const matches = keyMatcher(['card number']);
    expect(['cardNumber', 'card_numbers', 'number_card', 'card'].map(matches)).toEqual([true, true, false, false]);
  });
});

describe('keyMatcher with allow', () => {
  it('never matches a key of the allow list in any case', () => {
    const matches = keyMatcher(SECRET_WORDS, { allow: ['sort_key'] });
    expect(['sort_key', 'SORT_KEY', 'sortKey', 'api_key'].map(matches)).toEqual([false, false, true, true]);
  });
});

describe('redactMatcher', () => {
  it('adds the project words and leaves out the project allow keys', () => {
    setRedactLists({ words: ['otp', 'card number'], allow: ['sort_key'] });
    const matches = redactMatcher(SECRET_WORDS);
    expect(['otpCode', 'cardNumbers', 'sort_key', 'api_key', 'monkey'].map(matches)).toEqual([true, true, false, true, false]);
  });

  it('reads the lists that change after the matcher was made', () => {
    const matches = redactMatcher(SECRET_WORDS);
    const before = matches('otp');
    setRedactLists({ words: ['otp'] });
    expect([before, matches('otp')]).toEqual([false, true]);
  });

  it('joins the allow keys of the caller with the project allow keys', () => {
    setRedactLists({ allow: ['sort_key'] });
    const matches = redactMatcher(SECRET_WORDS, { allow: ['page_token'] });
    expect(['sort_key', 'page_token', 'access_token'].map(matches)).toEqual([false, false, true]);
  });
});

describe('setRedactLists', () => {
  it('keeps the lists until the next call and fills a missing list with none', () => {
    setRedactLists({ words: ['otp'], allow: ['sort_key'] });
    const first = redactLists();
    setRedactLists({ words: ['pin'] });
    expect([first, redactLists()]).toEqual([
      { words: ['otp'], allow: ['sort_key'] },
      { words: ['pin'], allow: [] },
    ]);
  });

  it('refuses a word without a letter or a digit', () => {
    expect(() => setRedactLists({ words: ['--'] })).toThrow(expect.objectContaining({ code: 'kernel.redact.word' }));
  });
});

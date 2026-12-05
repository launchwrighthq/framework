import { readFileSync } from 'node:fs';
import { setRedactLists } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { keyWords, redact, REDACTED } from '../../../src/index.mts';

afterEach(() => {
  setRedactLists({});
});

interface Case {
  key: string;
  words: string[];
  secret: boolean;
}

const KERNEL_CASES = JSON.parse(
  readFileSync(new URL('../../../../../kernel/fixtures/secret-keys.cases.json', import.meta.url), 'utf8'),
) as Case[];

describe('redact', () => {
  it('redacts keys with password, secret, token, key or authorization in any case, at any depth', () => {
    const input = {
      user: 'alice',
      Password: 'p',
      client_secret: 's',
      apiToken: 't',
      'x-api-key': 'k',
      headers: { Authorization: 'Bearer abc', accept: 'json' },
      list: [{ privateKey: 'pk', id: 1 }, 'plain'],
      nested: { deeper: { refreshTOKEN: 'r', count: 2 } },
    };
    expect(redact(input)).toEqual({
      user: 'alice',
      Password: REDACTED,
      client_secret: REDACTED,
      apiToken: REDACTED,
      'x-api-key': REDACTED,
      headers: { Authorization: REDACTED, accept: 'json' },
      list: [{ privateKey: REDACTED, id: 1 }, 'plain'],
      nested: { deeper: { refreshTOKEN: REDACTED, count: 2 } },
    });
  });

  it('redacts only whole words of a key, so monkey stays', () => {
    const input = { monkey: 1, tokenizer: 2, keyboard: 3, APIKey: 4, 'db.password': 5, key: 6, apiKeys: 7 };
    expect(redact(input)).toEqual({ monkey: 1, tokenizer: 2, keyboard: 3, APIKey: REDACTED, 'db.password': REDACTED, key: REDACTED, apiKeys: REDACTED });
  });

  it('adds the words of secrets.redact.words and keeps the keys of secrets.redact.allow', () => {
    setRedactLists({ words: ['otp'], allow: ['sort_key'] });
    const input = { otpCode: '1', sort_key: 'name', page_token: 'p', api_key: 'k' };
    expect(redact(input, [], { allow: ['page_token'] })).toEqual({ otpCode: REDACTED, sort_key: 'name', page_token: 'p', api_key: REDACTED });
  });

  it('keeps the keys of the allow list in any case, but not a key of keys', () => {
    const input = { sort_key: 'name', api_key: 'k', SSN: '1' };
    expect(redact(input, ['ssn'], { allow: ['SORT_KEY', 'ssn'] })).toEqual({ sort_key: 'name', api_key: REDACTED, SSN: REDACTED });
  });

  it.each([
    ['x-api-key', ['x', 'api', 'key']],
    ['refreshTOKEN', ['refresh', 'TOKEN']],
    ['APIKey', ['API', 'Key']],
    ['client_secret.v2', ['client', 'secret', 'v', '2']],
    ['monkey', ['monkey']],
  ])('splits the key %s into the words of the Python twin', (key, words) => {
    expect(keyWords(key)).toEqual(words);
  });

  it('redacts the secret keys of the shared kernel cases and keeps the others', () => {
    const input = Object.fromEntries(KERNEL_CASES.map((one) => [one.key, 1]));
    const expected = Object.fromEntries(KERNEL_CASES.map((one) => [one.key, one.secret ? REDACTED : 1]));
    expect(redact(input)).toEqual(expected);
    expect(KERNEL_CASES.map((one) => keyWords(one.key))).toEqual(KERNEL_CASES.map((one) => one.words));
  });

  it('redacts the given keys, matched in any case', () => {
    expect(redact({ email: 'a@b.c', SSN: '1', name: 'x' }, ['ssn', 'Email'])).toEqual({ email: REDACTED, SSN: REDACTED, name: 'x' });
  });

  it('redacts a whole object under a secret key', () => {
    expect(redact({ secrets: { a: 1 } })).toEqual({ secrets: REDACTED });
  });

  it('does not change the input', () => {
    const input = { token: 't', inner: { password: 'p' } };
    redact(input);
    expect(input).toEqual({ token: 't', inner: { password: 'p' } });
  });

  it('marks a cycle and keeps a shared object that is not a cycle', () => {
    const shared = { password: 'p', ok: 1 };
    const a: Record<string, unknown> = { one: shared, two: shared };
    a.self = a;
    expect(redact(a)).toEqual({ one: { password: REDACTED, ok: 1 }, two: { password: REDACTED, ok: 1 }, self: '[circular]' });
  });

  it('walks Maps and Errors, and keeps Dates and primitives', () => {
    const date = new Date(0);
    const err = Object.assign(new Error('boom'), { token: 't' });
    const out = redact({ m: new Map<string, unknown>([['apiKey', 'k'], ['n', 1]]), err, date, n: null, s: 'x' });
    expect(out.m).toEqual(new Map<string, unknown>([['apiKey', REDACTED], ['n', 1]]));
    expect(out.err).toMatchObject({ message: 'boom', token: REDACTED });
    expect(out.date).toBe(date);
    expect(redact('text')).toBe('text');
    expect(redact([{ token: 1 }])).toEqual([{ token: REDACTED }]);
  });
});

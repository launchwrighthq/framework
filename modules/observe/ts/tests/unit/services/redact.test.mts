import { setRedactLists } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeLogDriver, redact, redactText, secretKeyTest } from '../../../src/index.mts';

afterEach(() => {
  setRedactLists({});
});

describe('redact', () => {
  it('matches password, secret, token and authorization as words of a key', () => {
    const isSecret = secretKeyTest();
    for (const k of ['password', 'passwordHash', 'client_secret', 'secretKey', 'apiToken', 'X-Auth-Token', 'Authorization', 'proxy-authorization']) {
      expect(isSecret(k), k).toBe(true);
    }
    for (const k of ['inputTokens', 'user', 'tokenizer', 'authorized']) {
      expect(isSecret(k), k).toBe(false);
    }
  });

  it('copies deep values, and keeps the input unchanged', () => {
    const input = { a: { token: 't', b: [{ password: 'p' }] }, when: new Date('2026-11-11T00:00:00Z'), big: 10n };
    expect(redact(input)).toEqual({ a: { token: '[redacted]', b: [{ password: '[redacted]' }] }, when: '2026-11-11T00:00:00.000Z', big: '10' });
    expect(input.a.token).toBe('t');
  });

  it('marks a cycle, and keeps an object that appears twice side by side', () => {
    const shared = { n: 1 };
    const loop: Record<string, unknown> = { shared, again: shared };
    loop.self = loop;
    expect(redact(loop)).toEqual({ shared: { n: 1 }, again: { n: 1 }, self: '[circular]' });
  });

  it('turns an Error into name, message, stack and cause', () => {
    const out = redact({ err: new Error('outer', { cause: new Error('inner') }) }) as { err: Record<string, any> };
    expect(out.err).toMatchObject({ name: 'Error', message: 'outer', cause: { message: 'inner' } });
    expect(typeof out.err.stack).toBe('string');
  });
});

describe('redact: wider terms', () => {
  it.each(['cookie', 'Set-Cookie', 'x-api-key', 'apiKey', 'api_key', 'privateKey', 'accessKeyId', 'sessionId', 'credentials', 'sentryDsn', 'bearer', 'X-Auth'])(
    'redacts the value under the key %s',
    (key) => {
      expect(redact({ [key]: 'v' })).toEqual({ [key]: '[redacted]' });
    },
  );

  it.each(['cacheKey', 'idempotencyKey', 'inputTokens', 'author', 'keyboard'])('keeps the value under the key %s', (key) => {
    expect(redact({ [key]: 'v' })).toEqual({ [key]: 'v' });
  });
});

describe('redactText', () => {
  it.each([
    ['login failed: password: hunter2', 'login failed: password: [redacted]'],
    ['token=abc&user=bo', 'token=[redacted]&user=bo'],
    ['{"apiKey": "k1", "region": "eu"}', '{"apiKey": "[redacted]", "region": "eu"}'],
    ['Authorization: Bearer xyz.abc sent', 'Authorization: [redacted] sent'],
    ['bot token: 123456:AAH-x done', 'bot token: [redacted] done'],
    ['inputTokens=12 at 12:00', 'inputTokens=12 at 12:00'],
  ])('redacts the value of a secret key in %j', (text, expected) => {
    expect(redactText(text)).toBe(expected);
  });

  it('redacts text with the given terms', () => {
    expect(redactText('pin=1234 token=t', ['pin'])).toBe('pin=[redacted] token=t');
  });

  it('redacts the message text of a log line', async () => {
    const driver = new FakeLogDriver({});
    await driver.write({ level: 'warn', msg: 'login failed with password=hunter2' });
    expect(driver.lines.map((l) => l.msg)).toEqual(['login failed with password=[redacted]']);
  });
});

describe('secretKeyTest', () => {
  it('matches a term of three words in a row and keeps a key of the allow list', () => {
    const isSecret = secretKeyTest(['card security code', 'token'], ['token_count']);
    expect(['cardSecurityCode', 'card_code', 'token_count', 'TOKEN_COUNT', 'token'].map(isSecret)).toEqual([true, false, false, false, true]);
  });
});

describe('redact: project lists', () => {
  it('adds the words of secrets.redact.words and keeps the keys of secrets.redact.allow', () => {
    setRedactLists({ words: ['otp'], allow: ['session_id'] });
    expect(redact({ otpCode: '1', session_id: 's', password: 'p' })).toEqual({ otpCode: '[redacted]', session_id: 's', password: '[redacted]' });
    expect(redactText('otp=1 session_id=s')).toBe('otp=[redacted] session_id=s');
  });

  it('redacts the fields of a log line with the project lists', async () => {
    setRedactLists({ words: ['otp'], allow: ['session_id'] });
    const driver = new FakeLogDriver({});
    await driver.write({ level: 'info', msg: 'login', fields: { otp: '1', session_id: 's' } });
    expect(driver.lines[0]?.fields).toMatchObject({ otp: '[redacted]', session_id: 's' });
  });
});

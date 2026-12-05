import { describe, expect, it } from 'vitest';
import { cutUrl, cutUrlsIn, scrubString, scrubValue } from '../../../src/index.mts';
import { MAX_CHARS, TRUNCATED } from '../../../src/services/scrub.mts';

const BOT_TOKEN = `123456789:${'A'.repeat(20)}b_c-${'d'.repeat(11)}`;

describe('scrubString', () => {
  it.each([
    ['connect failed: postgres://app:fixture-pw@db:5432/app', 'connect failed: postgres://app:[redacted]@db:5432/app'],
    ['redis://:fixture-pw@cache:6379/0 refused', 'redis://:[redacted]@cache:6379/0 refused'],
    ['amqp://guest:fixture-pw@mq/vhost', 'amqp://guest:[redacted]@mq/vhost'],
    ['header Authorization: Bearer eyJhbGciOi.payload.sig', 'header Authorization: Bearer [redacted]'],
    [`POST https://api.telegram.org/bot${BOT_TOKEN}/sendMessage 502`, 'POST https://api.telegram.org/bot[redacted]/sendMessage 502'],
    [`token ${BOT_TOKEN} revoked`, 'token [redacted] revoked'],
  ])('removes the secret from %s', (input, expected) => {
    expect(scrubString(input)).toBe(expected);
  });

  it.each(['p@ss', 'pa/ss', 'pa#ss', 'pa?ss', 'a@b/c?d#e'])('removes a URL password that holds a delimiter: %s', (password) => {
    expect(scrubString(`connect failed: postgres://app:${password}@db:5432/app?sslmode=require`)).toBe('connect failed: postgres://app:[redacted]@db:5432/app?sslmode=require');
  });

  it('removes a URL password after a long run of scheme characters', () => {
    expect(scrubString(`${'x'.repeat(40)}postgres://u:fixture-pw@h/d`)).toBe(`${'x'.repeat(40)}postgres://u:[redacted]@h/d`);
  });

  it('cuts a long string at a word boundary', () => {
    const text = 'word '.repeat(5_000);
    const head = text.slice(0, MAX_CHARS);
    expect(scrubString(text)).toBe(head.slice(0, head.lastIndexOf(' ') + 1) + TRUNCATED);
    expect(scrubString('a://'.repeat(10_000))).toBe(TRUNCATED);
    expect(cutUrlsIn('a://'.repeat(10_000))).toBe('a://'.repeat(10_000));
  });

  it('keeps a URL without a password and a time of day unchanged', () => {
    const text = 'GET https://user@example.com/a?b=1 at 12:30:45';
    expect(scrubString(text)).toBe(text);
  });

  it('cuts the bound values that a query error appends', () => {
    expect(scrubString('Failed query: select 1 where id = $1\nparams: 42,secret-row-value')).toBe('Failed query: select 1 where id = $1');
  });
});

describe('scrubValue', () => {
  it('scrubs every string at every level and keeps other values', () => {
    const input = { a: ['postgres://u:fixture-pw@h/d', 3], b: { c: 'Bearer abc', d: true } };
    expect(scrubValue(input)).toEqual({ a: ['postgres://u:[redacted]@h/d', 3], b: { c: 'Bearer [redacted]', d: true } });
    expect(input.b.c).toBe('Bearer abc');
  });

  it('drops the row value keys only when dropKeys is set', () => {
    const input = { detail: 'Key (email)=(a@b.c) exists', nested: { params: [1], where: 'x' }, code: '23505' };
    expect(scrubValue(input, { dropKeys: true })).toEqual({ nested: {}, code: '23505' });
    expect(scrubValue(input)).toEqual(input);
  });
});

describe('cutUrlsIn', () => {
  it('removes the query and fragment of each absolute URL and each path inside a text', () => {
    expect(cutUrlsIn('GET https://a.example/x?t=1 then wss://b.example/s#k and /local?q=2')).toBe('GET https://a.example/x then wss://b.example/s and /local');
    expect(cutUrlsIn('"/cb?code=x"')).toBe('"/cb"');
  });

  it('keeps a question mark that follows no URL', () => {
    expect(cutUrlsIn('why did a/b fail? retry in 5s')).toBe('why did a/b fail? retry in 5s');
  });
});

describe('cutUrl', () => {
  it('removes the query and the fragment of a URL', () => {
    expect(cutUrl('https://app.example.com/enter?x=1#t=signed-token')).toBe('https://app.example.com/enter');
    expect(cutUrl('/play#tgWebAppData=user%3D1')).toBe('/play');
  });
});

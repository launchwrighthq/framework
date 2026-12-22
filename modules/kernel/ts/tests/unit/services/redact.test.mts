import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { keyMatcher, REDACTED, redactValue, SECRET_PARAMS, secretParam } from '../../../src/services/redact.mts';

describe('keyMatcher', () => {
  it('matches the plural of the last word of a term by default', () => {
    expect(keyMatcher(['token'])('inputTokens')).toBe(true);
  });

  it('matches no plural when plural is false', () => {
    const isSecret = keyMatcher(['token'], { plural: false });
    expect(['inputTokens', 'apiToken'].map(isSecret)).toEqual([false, true]);
  });
});

describe('redactValue', () => {
  it('redacts each matched key at any depth and keeps the input unchanged', () => {
    const input = { a: { token: 't', list: [{ password: 'p' }] }, when: new Date('2026-11-11T00:00:00Z'), big: 10n };
    expect(redactValue(input, keyMatcher(['token', 'password']))).toEqual({ a: { token: REDACTED, list: [{ password: REDACTED }] }, when: '2026-11-11T00:00:00.000Z', big: '10' });
    expect(input.a.token).toBe('t');
  });

  it('marks a cycle and keeps an object that appears twice side by side', () => {
    const shared = { n: 1 };
    const loop: Record<string, unknown> = { shared, again: shared };
    loop.self = loop;
    expect(redactValue(loop, () => false)).toEqual({ shared: { n: 1 }, again: { n: 1 }, self: '[circular]' });
  });
});

const PARAMS = JSON.parse(readFileSync(new URL('../../../../fixtures/secret-params.cases.json', import.meta.url), 'utf8')) as { names: string[]; cases: Array<{ name: string; secret: boolean }> };

describe('secretParam', () => {
  it('holds the shared list of secret parameter names', () => {
    expect(SECRET_PARAMS).toEqual(PARAMS.names);
  });

  it('finds a secret parameter by its whole name', () => {
    expect(PARAMS.cases.map((c) => [c.name, secretParam(c.name)])).toEqual(PARAMS.cases.map((c) => [c.name, c.secret]));
  });
});

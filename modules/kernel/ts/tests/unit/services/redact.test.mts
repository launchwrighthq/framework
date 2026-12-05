import { describe, expect, it } from 'vitest';
import { keyMatcher, REDACTED, redactValue } from '../../../src/services/redact.mts';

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

import { setRedactLists } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { changedKeys, jsonEqual, storedDiff, toJson } from '../../../src/index.mts';

afterEach(() => {
  setRedactLists({});
});

describe('changedKeys', () => {
  it('keeps only the top-level keys whose value changed', () => {
    const before = { name: 'Ann', tags: ['a'], plan: { tier: 1 }, gone: 1 };
    const after = { name: 'Ann', tags: ['a', 'b'], plan: { tier: 1 }, added: true };
    expect(changedKeys(before, after)).toEqual({
      before: { tags: ['a'], gone: 1 },
      after: { tags: ['a', 'b'], added: true },
    });
  });

  it('keeps each side whole for a create, a delete or a value that is not an object', () => {
    expect(changedKeys(null, { a: 1 })).toEqual({ before: null, after: { a: 1 } });
    expect(changedKeys({ a: 1 }, null)).toEqual({ before: { a: 1 }, after: null });
    expect(changedKeys([1], [2])).toEqual({ before: [1], after: [2] });
  });

  it('gives empty objects when nothing changed', () => {
    expect(changedKeys({ a: { b: 1, c: 2 } }, { a: { c: 2, b: 1 } })).toEqual({ before: {}, after: {} });
  });
});

describe('jsonEqual', () => {
  it('ignores key order and compares arrays in order', () => {
    expect(jsonEqual({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(jsonEqual([1, 2], [2, 1])).toBe(false);
    expect(jsonEqual({ a: null }, {})).toBe(false);
  });
});

describe('toJson', () => {
  it('gives the JSON form: Date as ISO text, bigint as text, undefined keys dropped', () => {
    expect(toJson({ at: new Date('2030-01-02T03:04:05Z'), n: 10n, gone: undefined })).toEqual({
      at: '2030-01-02T03:04:05.000Z',
      n: '10',
    });
    expect(toJson(undefined)).toBeNull();
  });

  it('throws audit.value.json for a cycle', () => {
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(() => toJson(a)).toThrow(expect.objectContaining({ code: 'audit.value.json' }));
  });
});

describe('storedDiff', () => {
  it('diffs first and redacts after, so a changed secret shows as a change', () => {
    const diff = storedDiff({ password: 'old', apiKey: 'k', name: 'A' }, { password: 'new', apiKey: 'k', name: 'B' }, []);
    expect(diff).toEqual({ before: { password: '[redacted]', name: 'A' }, after: { password: '[redacted]', name: 'B' } });
  });

  it('redacts the words of secrets.redact.words and keeps secrets.redact.allow and audit.allow keys', () => {
    setRedactLists({ words: ['otp'], allow: ['sort_key'] });
    const diff = storedDiff(null, { otpCode: '1', sort_key: 'name', page_token: 'p', apiToken: 't' }, [], { allow: ['page_token'] });
    expect(diff.after).toEqual({ otpCode: '[redacted]', sort_key: 'name', page_token: 'p', apiToken: '[redacted]' });
  });

  it('redacts the extra keys at any depth', () => {
    const diff = storedDiff(null, { profile: { phone: '+1', city: 'X' } }, ['phone']);
    expect(diff.after).toEqual({ profile: { phone: '[redacted]', city: 'X' } });
  });
});

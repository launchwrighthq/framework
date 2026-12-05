import { describe, expect, it } from 'vitest';
import { canonicalJson, HASH_PATTERN, imageHash } from '../../../src/index.mts';

describe('canonicalJson', () => {
  it('sorts keys at every depth and leaves out undefined members', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } })).toBe('{"a":{"d":[1,{"y":2,"z":1}]},"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });

  it('writes an undefined array item as null and a Date as an ISO string', () => {
    expect(canonicalJson([undefined, new Date('2026-01-02T03:04:05.000Z')])).toBe('[null,"2026-01-02T03:04:05.000Z"]');
  });

  it('throws renderer.props.json for a value that JSON cannot hold, with its path', () => {
    expect(() => canonicalJson({ a: [1, Number.NaN] })).toThrow(/props\.a\.1 is a number that is not finite/);
    expect(() => canonicalJson({ f: () => 1 })).toThrow(/props\.f is a function/);
    expect(() => canonicalJson({ n: 1n })).toThrow(/bigint/);
  });
});

describe('imageHash', () => {
  const base = { template: 'og.card', version: '1', props: { title: 'A' }, locale: 'en', format: 'png' };

  it('is a 64 character hex hash, stable for equal parts', () => {
    expect(imageHash(base)).toMatch(HASH_PATTERN);
    expect(imageHash({ ...base, props: { title: 'A' } })).toBe(imageHash(base));
  });

  it('changes with each part', () => {
    const all = [
      imageHash(base),
      imageHash({ ...base, template: 'og.other' }),
      imageHash({ ...base, version: '2' }),
      imageHash({ ...base, props: { title: 'B' } }),
      imageHash({ ...base, locale: 'ru' }),
      imageHash({ ...base, format: 'jpeg' }),
    ];
    expect(new Set(all).size).toBe(all.length);
  });
});

import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { jsonDefault, type JsonLiteral } from '../../../src/services/runtime.mts';

describe('jsonDefault', () => {
  it('gives each call its own copy of the value', () => {
    const make = jsonDefault({ tags: ['a'], limits: { day: 5 } });
    const first = make();
    first.tags.push('b');
    first.limits.day = 9;
    expect(make()).toEqual({ tags: ['a'], limits: { day: 5 } });
    expect(make()).not.toBe(make());
  });

  it('keeps the value of the call, also when the caller changes its object later', () => {
    const source: string[] = [];
    const make = jsonDefault(source);
    source.push('late');
    expect(make()).toEqual([]);
  });

  it('refuses a value that JSON does not hold', () => {
    const bad: unknown[] = [new Date(0), { at: undefined }, Number.NaN, [() => 1], new Map()];
    const codes = bad.map((value) => {
      try {
        jsonDefault(value as JsonLiteral);
        return 'accepted';
      } catch (error) {
        return error instanceof LaunchwrightError ? error.code : 'other';
      }
    });
    expect(codes).toEqual(bad.map(() => 'db.default.invalid'));
  });
});

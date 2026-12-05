import { describe, expect, it } from 'vitest';
import { FAMILY_PATTERN, familyKey, familyParts, familyPartsOf, familyRegex } from '../../../src/index.mts';

describe('familyKey', () => {
  it('builds a member key from the parts of a family', () => {
    expect(familyKey('proxy.share.{provider}', { provider: 'webshare' })).toBe('proxy.share.webshare');
    expect(familyKey('llm.{provider}.limit.{model}', { provider: 'open-ai', model: 'gpt_5' })).toBe('llm.open-ai.limit.gpt_5');
  });

  it('throws config.family.part for a missing or upper case part', () => {
    expect(() => familyKey('proxy.share.{provider}', {})).toThrow(expect.objectContaining({ code: 'config.family.part', context: { key: 'proxy.share.{provider}', part: 'provider' } }));
    expect(() => familyKey('proxy.share.{provider}', { provider: 'WebShare' })).toThrow(expect.objectContaining({ code: 'config.family.part' }));
  });
});

describe('familyParts', () => {
  it('lists the part names in key order', () => {
    expect(familyParts('llm.{provider}.limit.{model}')).toEqual(['provider', 'model']);
    expect(familyParts('feed.mode')).toEqual([]);
  });
});

describe('familyRegex', () => {
  it('matches each member key and no other key', () => {
    const regex = familyRegex('proxy.share.{provider}');
    expect(regex.test('proxy.share.webshare')).toBe(true);
    expect(regex.test('proxy.share.web-share')).toBe(true);
    expect(regex.test('proxy.share')).toBe(false);
    expect(regex.test('proxy.share.a.b')).toBe(false);
    expect(regex.test('proxy.shares.webshare')).toBe(false);
  });
});

describe('prefix family segments', () => {
  it('builds and matches a member key of a prefix_{name} segment', () => {
    const pattern = 'recipe.auto_activate_{channel}';
    expect(FAMILY_PATTERN.test(pattern)).toBe(true);
    expect(familyParts(pattern)).toEqual(['channel']);
    expect(familyKey(pattern, { channel: 'slack' })).toBe('recipe.auto_activate_slack');
    expect(familyRegex(pattern).test('recipe.auto_activate_email')).toBe(true);
    expect(familyRegex(pattern).test('recipe.email')).toBe(false);
  });

  it('refuses a name before a suffix and a prefix without its underscore', () => {
    expect(['recipe.{channel}_auto', 'recipe.auto{channel}', 'auto_{p}.x'].map((key) => FAMILY_PATTERN.test(key))).toEqual([false, false, false]);
  });
});

describe('familyPartsOf', () => {
  it('restricts the member keys of a family to the allowed parts', () => {
    const parts = familyPartsOf('proxy.share.{provider}', { provider: ['webshare', 'iproyal', 'webshare'] });
    expect(parts).toEqual({ provider: ['iproyal', 'webshare'] });
    const regex = familyRegex('proxy.share.{provider}', parts);
    expect([regex.test('proxy.share.webshare'), regex.test('proxy.share.bogus')]).toEqual([true, false]);
  });

  it('throws config.registry.parts for parts that do not fit the key', () => {
    const cases: Array<Record<string, string[]>> = [{ other: ['a'] }, { provider: [] }, { provider: ['Bad'] }];
    for (const parts of cases) {
      expect(() => familyPartsOf('proxy.share.{provider}', parts)).toThrow(expect.objectContaining({ code: 'config.registry.parts' }));
    }
  });
});

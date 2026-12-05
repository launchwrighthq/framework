import { describe, expect, it } from 'vitest';
import { defineAbtest, defineAbtests, evenWeights, splitSchema } from '../../../src/index.mts';

const hero = defineAbtest('home.hero', { groups: ['plain', 'bold'], actions: ['click'], goals: [{ name: 'clicked', action: 'click' }], summary: 'Hero face' });

describe('defineAbtest', () => {
  it('refuses a bad name, one group, a repeated group and a goal on an unknown action', () => {
    const bad = (fn: () => unknown) => expect(fn).toThrow(expect.objectContaining({ code: 'abtests.test.invalid' }));
    bad(() => defineAbtest('Home Hero', { groups: ['a', 'b'], summary: 's' }));
    bad(() => defineAbtest('x', { groups: ['a'] as unknown as ['a', 'a'], summary: 's' }));
    bad(() => defineAbtest('x', { groups: ['a', 'a'], summary: 's' }));
    bad(() => defineAbtest('x', { groups: ['a', 'b'], goals: [{ name: 'g', action: 'press' }], summary: 's' }));
    bad(() => defineAbtest('x', { groups: ['a', 'b'], summary: ' ' }));
  });
});

describe('defineAbtests', () => {
  it('gives each test a config key that is off with even weights by default', () => {
    const catalog = defineAbtests(hero, defineAbtest('pricing', { groups: ['a', 'b', 'c'], summary: 'Pricing' }));
    expect([...catalog.registry.entries.keys()].sort()).toEqual(['abtests.home.hero', 'abtests.pricing']);
    expect(catalog.registry.entry('abtests.pricing').default).toEqual({ enabled: false, weights: { a: 34, b: 33, c: 33 } });
    expect(catalog.get('home.hero').key).toBe('abtests.home.hero');
    expect(() => catalog.get('none')).toThrow(expect.objectContaining({ code: 'abtests.test.unknown' }));
  });

  it('refuses a test twice and a test name that another test name holds', () => {
    expect(() => defineAbtests(hero, hero)).toThrow(expect.objectContaining({ code: 'abtests.test.invalid' }));
    expect(() => defineAbtests(defineAbtest('home', { groups: ['a', 'b'], summary: 's' }), hero)).toThrow(expect.objectContaining({ code: 'abtests.test.invalid' }));
  });
});

describe('splitSchema', () => {
  it('takes weights that name every group and add up to 100', () => {
    const schema = splitSchema(['a', 'b']);
    expect(schema.safeParse({ enabled: true, weights: { a: 40, b: 60 } }).success).toBe(true);
    expect(schema.safeParse({ enabled: true, weights: { a: 40, b: 50 } }).success).toBe(false);
    expect(schema.safeParse({ enabled: true, weights: { a: 40, c: 60 } }).success).toBe(false);
    expect(evenWeights(['a', 'b'])).toEqual({ a: 50, b: 50 });
  });
});

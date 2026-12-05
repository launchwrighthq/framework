import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { defineModalRanks, rankRows } from '../../../../src/core/index.mts';

describe('defineModalRanks', () => {
  it('gives the rank table back frozen', () => {
    const ranks = defineModalRanks({ offer: 70, welcome: 25 } as const);
    expect([ranks.offer, Object.isFrozen(ranks)]).toEqual([70, true]);
  });

  it('refuses a rank that is not a finite number', () => {
    expect(() => defineModalRanks({ offer: Number.NaN })).toThrow(LaunchwrightError);
  });

  it('refuses an id that is not a modal id', () => {
    expect(() => defineModalRanks({ 'two words': 1 })).toThrow(/modal id/);
  });
});

describe('rankRows', () => {
  it('lists the highest rank first and a tie by id', () => {
    expect(rankRows({ b: 10, a: 10, c: 40 })).toEqual([
      { modal: 'c', rank: 40 },
      { modal: 'a', rank: 10 },
      { modal: 'b', rank: 10 },
    ]);
  });
});

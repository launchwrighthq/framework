import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newcombe, type Share, wilson } from '../../../src/index.mts';

interface Fixture {
  wilson: Array<{ reached: number; exposed: number; low: number; high: number }>;
  newcombe: Array<{ a: Share; b: Share; value: number; low: number; high: number }>;
}

const fixture = JSON.parse(readFileSync(new URL('../../../../fixtures/golden/intervals/intervals.json', import.meta.url), 'utf8')) as Fixture;

describe('wilson', () => {
  it.each(fixture.wilson)('gives the published interval for $reached of $exposed', (c) => {
    const w = wilson(c.reached, c.exposed);
    expect(w.low).toBeCloseTo(c.low, 4);
    expect(w.high).toBeCloseTo(c.high, 4);
  });

  it('gives [0, 0] when nobody was exposed', () => {
    expect(wilson(0, 0)).toEqual({ low: 0, high: 0 });
  });
});

describe('newcombe', () => {
  it.each(fixture.newcombe)('gives the published hybrid score interval of $b.reached/$b.exposed minus $a.reached/$a.exposed', (c) => {
    const d = newcombe(c.a, c.b);
    expect(d?.value).toBeCloseTo(c.value, 4);
    expect(d?.low).toBeCloseTo(c.low, 4);
    expect(d?.high).toBeCloseTo(c.high, 4);
  });

  it('gives null when a group has nobody', () => {
    expect(newcombe({ reached: 0, exposed: 0 }, { reached: 1, exposed: 2 })).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { runSeed } from '../../../src/services/seed.mts';

describe('runSeed', () => {
  it('takes the seed from LW_TEST_SEED', () => {
    expect(runSeed({ LW_TEST_SEED: '48213' })).toBe(48213);
  });

  it('makes a new positive seed when none is set', () => {
    const seed = runSeed({});
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThan(0);
  });

  it('refuses a seed that is not a positive integer', () => {
    expect(() => runSeed({ LW_TEST_SEED: 'abc' })).toThrow(expect.objectContaining({ code: 'testing.env' }));
  });
});

import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../../src/services/seeded-random.mts';
import { withEnv } from '../../../src/services/with-env.mts';

describe('seededRandom', () => {
  it('gives the same numbers for the same seed', () => {
    const a = seededRandom(7);
    const b = seededRandom(7);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    for (const n of first) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });

  it('gives other numbers for another seed', () => {
    expect(seededRandom(7)()).not.toBe(seededRandom(8)());
  });

  it('uses the run seed by default', async () => {
    const expected = seededRandom(48213)();
    await withEnv({ LW_TEST_SEED: '48213' }, () => {
      expect(seededRandom()()).toBe(expected);
    });
  });
});

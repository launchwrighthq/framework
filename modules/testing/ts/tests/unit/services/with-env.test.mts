import { describe, expect, it } from 'vitest';
import { withEnv } from '../../../src/services/with-env.mts';

describe('withEnv', () => {
  it('sets the variables for the function and restores them', async () => {
    const before = process.env.LW_TEST_EXAMPLE;
    const seen = await withEnv({ LW_TEST_EXAMPLE: 'on' }, () => process.env.LW_TEST_EXAMPLE);
    expect(seen).toBe('on');
    expect(process.env.LW_TEST_EXAMPLE).toBe(before);
  });

  it('removes a variable for the function when the value is undefined', async () => {
    await withEnv({ LW_TEST_A: 'a' }, async () => {
      await withEnv({ LW_TEST_A: undefined }, () => {
        expect('LW_TEST_A' in process.env).toBe(false);
      });
      expect(process.env.LW_TEST_A).toBe('a');
    });
  });

  it('restores the variables when the function throws', async () => {
    await expect(
      withEnv({ LW_TEST_B: 'b' }, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect('LW_TEST_B' in process.env).toBe(false);
  });
});

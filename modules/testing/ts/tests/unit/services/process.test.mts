import { afterEach, describe, expect, it, vi } from 'vitest';
import { childEnv } from '../../../src/services/process.mts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('childEnv', () => {
  it('keeps the arguments of this lw test from its children', () => {
    vi.stubEnv('LW_TEST_ARGS', '["cache"]');
    vi.stubEnv('LW_TEST_SEED', '11');
    const env = childEnv({ EXTRA: '1' });
    expect(env).not.toHaveProperty('LW_TEST_ARGS');
    expect(env).toMatchObject({ LW_TEST_SEED: '11', EXTRA: '1' });
  });
});

// The stamp that the build preset writes into the bundle.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bundleStamp } from '../../../src/index.mts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('bundleStamp', () => {
  it('reads the version and the release that the build defines', () => {
    vi.stubEnv('LW_VERSION', '1.4.0');
    vi.stubEnv('LW_RELEASE', '1842-a1b2c3d');
    expect(bundleStamp()).toEqual({ version: '1.4.0', release: '1842-a1b2c3d' });
  });

  it('gives 0.0.0 and dev when the build defines nothing', () => {
    vi.stubEnv('LW_VERSION', '');
    vi.stubEnv('LW_RELEASE', '');
    expect(bundleStamp()).toEqual({ version: '0.0.0', release: 'dev' });
  });
});

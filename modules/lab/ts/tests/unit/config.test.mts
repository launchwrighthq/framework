import { describe, expect, it } from 'vitest';
import { BODY_LIMIT } from '../../src/config.mts';
import { DEFAULT_DEVICES, labConfig, labDevices } from '../../src/index.mts';

describe('labConfig', () => {
  it('fills every default of an empty section', () => {
    expect(labConfig.parse({})).toEqual({
      devices: {},
      serve: ['lab/', 'apps/*/src/', 'brand/', 'docs/specs/', 'node_modules/@fontsource*/'],
      maxFileBytes: 5_000_000,
      client: 'apps/client/vite.config.ts',
      port: expect.any(Number),
      bodyMaxBytes: BODY_LIMIT,
      apps: ['apps/console/vite.config.ts'],
      kit: { css: [] },
    });
  });

  it('refuses a device without a scale', () => {
    expect(labConfig.safeParse({ devices: { fold: { width: 673, height: 841 } } }).success).toBe(false);
  });
});

describe('labDevices', () => {
  it('adds a config device and replaces a default of the same name', () => {
    const fold = { width: 673, height: 841, scale: 2.6 };
    const phone = { width: 393, height: 852, scale: 3 };
    expect(labDevices(labConfig.parse({ devices: { fold, phone } }))).toEqual({ ...DEFAULT_DEVICES, fold, phone });
  });
});

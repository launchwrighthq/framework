import { describe, expect, it } from 'vitest';
import { BUILDER_SWEEP_EVERY_MS, landingsConfig } from '../../../src/services/landings-config.mts';
import { BUILDER_DEFAULTS } from '../../../src/services/builder-runs.mts';

describe('landingsConfig', () => {
  it('gives the builder limits of the run service when the section names none', () => {
    expect(landingsConfig.parse({}).builder).toEqual({ ...BUILDER_DEFAULTS, sweepEveryMs: BUILDER_SWEEP_EVERY_MS });
  });

  it('takes the limits that the project sets', () => {
    const builder = { runsPerGeneration: 3, generationsPerDay: 0, locales: ['en', 'pt-BR'], sweepEveryMs: 30_000 };
    expect(landingsConfig.parse({ builder }).builder).toEqual(builder);
  });

  it('refuses a locale of another shape, no locale and an unknown key', () => {
    expect(landingsConfig.safeParse({ builder: { locales: ['english'] } }).success).toBe(false);
    expect(landingsConfig.safeParse({ builder: { locales: [] } }).success).toBe(false);
    expect(landingsConfig.safeParse({ builder: { runs: 3 } }).success).toBe(false);
  });
});

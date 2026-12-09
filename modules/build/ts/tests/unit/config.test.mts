import { describe, expect, it } from 'vitest';
import { buildConfig, DEFAULT_BUDGET, DEFAULT_PAYLOAD_KB } from '../../src/index.mts';

const DEFAULTS = { payloadKb: DEFAULT_PAYLOAD_KB, scriptKbBrotli: 375, maxPreloads: 5, maxStylesheets: 2 };

describe('buildConfig', () => {
  it('gives the default payload cap and the default page budget to an empty section', () => {
    expect(buildConfig.parse(undefined)).toEqual({ budget: DEFAULTS });
    expect(buildConfig.parse({})).toEqual({ budget: DEFAULTS });
    expect(buildConfig.parse({ budget: {} })).toEqual({ budget: { payloadKb: DEFAULT_PAYLOAD_KB, ...DEFAULT_BUDGET } });
  });

  it('keeps a payload cap that the project sets', () => {
    expect(buildConfig.parse({ budget: { payloadKb: 16 } })).toEqual({ budget: { ...DEFAULTS, payloadKb: 16 } });
  });

  it('keeps each page budget key that the project sets', () => {
    expect(buildConfig.parse({ budget: { scriptKbBrotli: 500, maxPreloads: 8, maxStylesheets: 0 } })).toEqual({
      budget: { payloadKb: DEFAULT_PAYLOAD_KB, scriptKbBrotli: 500, maxPreloads: 8, maxStylesheets: 0 },
    });
  });

  it('refuses a script cap of zero, a negative count and a count that is not whole', () => {
    expect(buildConfig.safeParse({ budget: { scriptKbBrotli: 0 } }).success).toBe(false);
    expect(buildConfig.safeParse({ budget: { maxPreloads: -1 } }).success).toBe(false);
    expect(buildConfig.safeParse({ budget: { maxStylesheets: 1.5 } }).success).toBe(false);
  });

  it('refuses a payload cap of zero or below', () => {
    expect(buildConfig.safeParse({ budget: { payloadKb: 0 } }).success).toBe(false);
    expect(buildConfig.safeParse({ budget: { payloadKb: -1 } }).success).toBe(false);
  });

  it('refuses an unknown key in the section and in the budget', () => {
    expect(buildConfig.safeParse({ budgets: {} }).success).toBe(false);
    expect(buildConfig.safeParse({ budget: { payloadKb: 16, scriptKb: 1 } }).success).toBe(false);
  });
});

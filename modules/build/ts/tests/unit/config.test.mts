import { describe, expect, it } from 'vitest';
import { buildConfig, DEFAULT_PAYLOAD_KB } from '../../src/index.mts';

describe('buildConfig', () => {
  it('gives the default payload cap to an empty section', () => {
    expect(buildConfig.parse(undefined)).toEqual({ budget: { payloadKb: DEFAULT_PAYLOAD_KB } });
    expect(buildConfig.parse({})).toEqual({ budget: { payloadKb: DEFAULT_PAYLOAD_KB } });
  });

  it('keeps a payload cap that the project sets', () => {
    expect(buildConfig.parse({ budget: { payloadKb: 16 } })).toEqual({ budget: { payloadKb: 16 } });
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

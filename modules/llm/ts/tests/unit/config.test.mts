// The llm config section: the `limits` entry and the `effort` map agree with contracts/llm-routing.schema.json, and
// the profile schema takes the strings that envProfiles of the kernel gives.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { llmConfig, MAX_TOKENS_DEFAULT, profileConfig } from '../../src/config.mts';

const CONTRACT = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../contracts/llm-routing.schema.json', import.meta.url)), 'utf8')) as {
  properties: { effort: { additionalProperties: { enum: string[] } } };
  $defs: { limits: { minProperties: number; properties: { onInvalid: { enum: string[] }; onTruncated: { enum: string[] } } } };
};

function limitsAccepted(entry: unknown): boolean {
  return llmConfig.safeParse({ limits: { classify: entry } }).success;
}

describe('llmConfig', () => {
  it('refuses a limits entry with no limit, as the contract does', () => {
    expect(CONTRACT.$defs.limits.minProperties).toBe(1);
    expect(limitsAccepted({})).toBe(false);
  });

  it('accepts a limits entry with one limit', () => {
    expect(limitsAccepted({ attempts: 0 })).toBe(true);
    expect(limitsAccepted({ budgetMs: 5000 })).toBe(true);
  });

  it('accepts onInvalid from the enum of the contract', () => {
    for (const value of CONTRACT.$defs.limits.properties.onInvalid.enum) expect(limitsAccepted({ onInvalid: value })).toBe(true);
    expect(limitsAccepted({ onInvalid: 'skip' })).toBe(false);
  });

  it('accepts onTruncated from the enum of the contract', () => {
    for (const value of CONTRACT.$defs.limits.properties.onTruncated.enum) expect(limitsAccepted({ onTruncated: value })).toBe(true);
    expect(limitsAccepted({ onTruncated: 'keep' })).toBe(false);
  });

  it('accepts each effort level of the contract and defaults to an empty map', () => {
    for (const level of CONTRACT.properties.effort.additionalProperties.enum) expect(llmConfig.parse({ effort: { summarize: level } }).effort).toEqual({ summarize: level });
    expect(llmConfig.parse({}).effort).toEqual({});
  });

  it('refuses an effort level outside the contract and names the task', () => {
    const parsed = llmConfig.safeParse({ effort: { summarize: 'extreme' } });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(['effort', 'summarize']);
  });

  it('refuses a limits entry with an unknown key', () => {
    expect(limitsAccepted({ budgetMs: 5000, deadlineMs: 1 })).toBe(false);
  });

  it('accepts a prices rate with cache read and write rates', () => {
    const rate = { driver: 'anthropic', model: 'claude-opus-5-5', inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 };
    expect(llmConfig.parse({ prices: { rates: [rate] } }).prices.rates).toEqual([rate]);
  });

  it('accepts a prices rate with a 1-hour cache write rate and a prompt tier', () => {
    const rate = { driver: 'anthropic', model: 'm', inputPerMTok: 1, outputPerMTok: 5, cacheWrite1hPerMTok: 2, tiers: [{ abovePromptTokens: 100_000, inputPerMTok: 5, outputPerMTok: 25 }] };
    expect(llmConfig.parse({ prices: { rates: [rate] } }).prices.rates).toEqual([rate]);
  });

  it('defaults maxTokensDefault to the old constant and reads the profile overrides', () => {
    const parsed = llmConfig.parse({ profiles: { p: { driver: 'anthropic', noForcedTool: 'false' } } });
    expect(parsed.maxTokensDefault).toBe(MAX_TOKENS_DEFAULT);
    expect(parsed.profiles['p']).toMatchObject({ noForcedTool: false });
    expect(parsed.profiles['p']?.noDisabledThinking).toBeUndefined();
  });

  it('refuses a prices rate with a negative cache rate', () => {
    const rate = { driver: 'anthropic', model: 'm', inputPerMTok: 1, outputPerMTok: 1 };
    expect(llmConfig.safeParse({ prices: { rates: [{ ...rate, cacheReadPerMTok: -1 }] } }).success).toBe(false);
    expect(llmConfig.safeParse({ prices: { rates: [{ ...rate, cacheWritePerMTok: -1 }] } }).success).toBe(false);
  });
});

describe('profileConfig', () => {
  it('converts a string of digits and an exact true or false', () => {
    const p = profileConfig.parse({ driver: 'openai', timeoutMs: '1500', maxTokens: '800', maxInflight: '4', bindsSchema: 'false', alwaysThinks: 'true', noTemperature: 'false' });
    expect(p).toMatchObject({ timeoutMs: 1500, maxTokens: 800, maxInflight: 4, bindsSchema: false, alwaysThinks: true, noTemperature: false });
  });

  it('keeps an absent field absent and gives the defaults', () => {
    const p = profileConfig.parse({ driver: 'openai' });
    expect(p).toMatchObject({ timeoutMs: 60_000, alwaysThinks: false, noTemperature: false });
    expect('maxTokens' in p).toBe(false);
    expect('maxInflight' in p).toBe(false);
    expect('bindsSchema' in p).toBe(false);
  });

  it.each([
    ['timeoutMs', '1.5'],
    ['maxTokens', ' 800'],
    ['maxInflight', '0'],
    ['maxInflight', ''],
    ['bindsSchema', 'yes'],
    ['alwaysThinks', 'True'],
    ['noTemperature', '1'],
  ])('refuses %s set to %j', (field, value) => {
    expect(profileConfig.safeParse({ driver: 'openai', [field]: value }).success).toBe(false);
  });
});

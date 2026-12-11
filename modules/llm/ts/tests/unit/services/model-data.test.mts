// The model file that TS and Python read, and the profile flags that replace its lists.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { knownRates, KNOWN_RATES_DATE, modelData, readModelData, refusesDisabledThinking } from '../../../src/services/model-data.mts';

describe('readModelData', () => {
  it('reads the model lists and the known rates from one file', () => {
    expect(modelData.anthropic.noDisabledThinking).toContain('claude-opus-5-5');
    expect(modelData.anthropic.noForcedTool).toContain('claude-sonnet-5-5');
    expect(knownRates).toBe(modelData.rates);
    expect(KNOWN_RATES_DATE).toBe(modelData.ratesDate);
  });

  it('throws llm.models.invalid for a file of another shape', async () => {
    const file = join(await tmpDir(), 'models.json');
    writeFileSync(file, JSON.stringify({ ratesDate: '2026-12-05', rates: [] }));
    expect(() => readModelData(pathToFileURL(file))).toThrow(expect.objectContaining({ code: 'llm.models.invalid' }));
    expect(() => readModelData(pathToFileURL(file))).toThrow(LaunchwrightError);
  });
});

describe('refusesDisabledThinking', () => {
  it('follows the list of the model file when the profile sets no flag', () => {
    expect(refusesDisabledThinking({ alwaysThinks: false }, 'anthropic.claude-sonnet-5-5')).toBe(true);
    expect(refusesDisabledThinking({ alwaysThinks: false }, 'claude-opus-4-8')).toBe(false);
  });

  it('takes the profile flag noDisabledThinking over the list', () => {
    expect(refusesDisabledThinking({ alwaysThinks: false, noDisabledThinking: true }, 'claude-opus-4-8')).toBe(true);
    expect(refusesDisabledThinking({ alwaysThinks: false, noDisabledThinking: false }, 'claude-opus-5-5')).toBe(false);
  });

  it('refuses disabled thinking on every model of a profile that always thinks', () => {
    expect(refusesDisabledThinking({ alwaysThinks: true, noDisabledThinking: false }, 'claude-opus-4-8')).toBe(true);
  });
});

// The model facts of `fixtures/models.json`: the model lists of the anthropic driver and the
// known rates. The Python package reads the same file.
import { readFileSync } from 'node:fs';
import { LaunchwrightError, moduleFixture, z } from '@launchwrighthq/kernel';
import { rateConfig } from '../config.mts';
import { listsModel } from './model-match.mts';
import type { Rate } from './prices.mts';

const modelFile = z.strictObject({
  about: z.string(),
  ratesDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  anthropic: z.strictObject({
    noDisabledThinking: z.array(z.string().min(1)),
    noDisabledThinkingAboveHigh: z.array(z.string().min(1)),
    noForcedTool: z.array(z.string().min(1)),
  }),
  rates: z.array(rateConfig),
});

/** The parsed model file. */
export interface ModelData {
  ratesDate: string;
  anthropic: { noDisabledThinking: readonly string[]; noDisabledThinkingAboveHigh: readonly string[]; noForcedTool: readonly string[] };
  rates: readonly Rate[];
}

/** Reads and checks the model file. Throws `llm.models.invalid` when it is missing, not JSON or of another shape. */
export function readModelData(file: URL = moduleFixture(import.meta.url, 'models.json')): ModelData {
  try {
    return modelFile.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (cause) {
    throw new LaunchwrightError('llm.models.invalid', `The model file ${file.href} is missing or invalid.`, { cause, context: { file: file.href } });
  }
}

/** The model file of the package, read once at load. */
export const modelData: ModelData = readModelData();

/** The date of the rates of `knownRates`. */
export const KNOWN_RATES_DATE = modelData.ratesDate;

/** Rates that a project gets without config. `llm.prices.rates` and the price table win over them. */
export const knownRates: readonly Rate[] = Object.freeze(modelData.rates);

/** The flags of a profile that decide whether its model thinks on every call. */
export interface ThinkingFlags {
  alwaysThinks: boolean;
  noDisabledThinking?: boolean | undefined;
}

/**
 * True when `model` refuses disabled thinking at every effort: the profile flag `alwaysThinks`,
 * else the profile flag `noDisabledThinking`, else the list of the model file.
 */
export function refusesDisabledThinking(profile: ThinkingFlags, model: string): boolean {
  return profile.alwaysThinks || (profile.noDisabledThinking ?? listsModel(modelData.anthropic.noDisabledThinking, model));
}

// The last price source of a call: a rate table dated 2026-07-12. USD per million tokens, standard (cache-miss) rates.
// The rows of claude-opus-5-5, claude-opus-5, claude-sonnet-5-5, claude-haiku-5-5,
// claude-fable-5-2 and claude-mythos-5-2 come from the Anthropic price list of the day of
// `KNOWN_RATES_DATE`. A row has a cache rate only where that list gives one. Cache writes are the
// 5-minute rate.
// `deepseek-chat` and `deepseek-reasoner` are old names that bill at the v4-flash rate.
// Update the date and the rows together when a provider changes a price.
import type { Rate } from './prices.mts';

/** The date of the rates of `knownRates`. */
export const KNOWN_RATES_DATE = '2026-11-03';

/** Rates that a project gets without config. `llm.prices.rates` and the price table win over them. */
export const knownRates: readonly Rate[] = Object.freeze([
  { driver: 'anthropic', model: 'claude-opus-5-5', inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 },
  { driver: 'anthropic', model: 'claude-opus-5', inputPerMTok: 5, outputPerMTok: 25 },
  { driver: 'anthropic', model: 'claude-sonnet-5-5', inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1 },
  { driver: 'anthropic', model: 'claude-haiku-5-5', inputPerMTok: 0.1, outputPerMTok: 0.5 },
  { driver: 'anthropic', model: 'claude-fable-5-2', inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2 },
  { driver: 'anthropic', model: 'claude-mythos-5-2', inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2 },
  { driver: 'anthropic', model: 'claude-fable-5', inputPerMTok: 10, outputPerMTok: 50 },
  { driver: 'anthropic', model: 'claude-mythos-5', inputPerMTok: 10, outputPerMTok: 50 },
  { driver: 'anthropic', model: 'claude-opus-4-8', inputPerMTok: 5, outputPerMTok: 25 },
  { driver: 'anthropic', model: 'claude-opus-4-7', inputPerMTok: 5, outputPerMTok: 25 },
  { driver: 'anthropic', model: 'claude-opus-4-6', inputPerMTok: 5, outputPerMTok: 25 },
  { driver: 'anthropic', model: 'claude-sonnet-5', inputPerMTok: 3, outputPerMTok: 15 },
  { driver: 'anthropic', model: 'claude-sonnet-4-6', inputPerMTok: 3, outputPerMTok: 15 },
  { driver: 'anthropic', model: 'claude-haiku-4-5', inputPerMTok: 1, outputPerMTok: 5 },
  { driver: 'openai-compatible', model: 'deepseek-v4-pro', inputPerMTok: 0.435, outputPerMTok: 0.87 },
  { driver: 'openai-compatible', model: 'deepseek-v4-flash', inputPerMTok: 0.14, outputPerMTok: 0.28 },
  { driver: 'openai-compatible', model: 'deepseek-chat', inputPerMTok: 0.14, outputPerMTok: 0.28 },
  { driver: 'openai-compatible', model: 'deepseek-reasoner', inputPerMTok: 0.14, outputPerMTok: 0.28 },
]);

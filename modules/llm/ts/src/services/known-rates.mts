// The last price source of a call. USD per million tokens, standard (cache-miss) rates.
// The `anthropic` rows come from the Claude API model reference of the day of `KNOWN_RATES_DATE`.
// Each has both cache rates: a cache read costs 0.1 times the input rate and a 5-minute cache
// write 1.25 times, except where the reference lists a cache-read price. A model id takes the row
// of its longest listed prefix, so a model with other rates than its prefix needs its own row.
// The other rows come from a rate table dated 2026-07-12. `deepseek-chat` and `deepseek-reasoner`
// are old names that bill at the v4-flash rate.
// Update the date and the rows together when a provider changes a price.
import type { Rate } from './prices.mts';

/** The date of the rates of `knownRates`. */
export const KNOWN_RATES_DATE = '2026-12-05';

/** Rates that a project gets without config. `llm.prices.rates` and the price table win over them. */
export const knownRates: readonly Rate[] = Object.freeze([
  { driver: 'anthropic', model: 'claude-opus-5-5', inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 },
  { driver: 'anthropic', model: 'claude-opus-5', inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
  { driver: 'anthropic', model: 'claude-sonnet-5-5', inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5 },
  { driver: 'anthropic', model: 'claude-haiku-5-5', inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 },
  { driver: 'anthropic', model: 'claude-fable-5-2', inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2, cacheWritePerMTok: 10 },
  { driver: 'anthropic', model: 'claude-mythos-5-2', inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2, cacheWritePerMTok: 10 },
  { driver: 'anthropic', model: 'claude-fable-5-1', inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 0.25, cacheWritePerMTok: 12.5 },
  { driver: 'anthropic', model: 'claude-mythos-5-1', inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 0.25, cacheWritePerMTok: 12.5 },
  { driver: 'anthropic', model: 'claude-fable-5', inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1, cacheWritePerMTok: 12.5 },
  { driver: 'anthropic', model: 'claude-mythos-5', inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1, cacheWritePerMTok: 12.5 },
  { driver: 'anthropic', model: 'claude-opus-4-8', inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
  { driver: 'anthropic', model: 'claude-opus-4-7', inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
  { driver: 'anthropic', model: 'claude-opus-4-6', inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
  { driver: 'anthropic', model: 'claude-sonnet-5', inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2, cacheWritePerMTok: 2.5 },
  { driver: 'anthropic', model: 'claude-sonnet-4-6', inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 },
  { driver: 'anthropic', model: 'claude-haiku-4-5', inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.1, cacheWritePerMTok: 1.25 },
  { driver: 'openai-compatible', model: 'deepseek-v4-pro', inputPerMTok: 0.435, outputPerMTok: 0.87 },
  { driver: 'openai-compatible', model: 'deepseek-v4-flash', inputPerMTok: 0.14, outputPerMTok: 0.28 },
  { driver: 'openai-compatible', model: 'deepseek-chat', inputPerMTok: 0.14, outputPerMTok: 0.28 },
  { driver: 'openai-compatible', model: 'deepseek-reasoner', inputPerMTok: 0.14, outputPerMTok: 0.28 },
]);

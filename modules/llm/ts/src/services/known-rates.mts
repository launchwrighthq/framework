// The last price source of a call: a rate table dated 2026-07-12. USD per million tokens, standard (cache-miss) rates.
// `deepseek-chat` and `deepseek-reasoner` are old names that bill at the v4-flash rate.
// Update the date and the rows together when a provider changes a price.
import type { Rate } from './prices.mts';

/** The date of the rates of `knownRates`. */
export const KNOWN_RATES_DATE = '2026-07-12';

/** Rates that a project gets without config. `llm.prices.rates` and the price table win over them. */
export const knownRates: readonly Rate[] = Object.freeze([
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

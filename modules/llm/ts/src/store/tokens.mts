import { token } from '@launchwrighthq/kernel';
import type { CallLog } from './services/calls.mts';
import type { PriceBook } from './services/prices.mts';
import type { PromptOverrides } from './services/prompt-store.mts';

/** The price table. Bound when `DB` is bound. */
export const LLM_PRICES = token<PriceBook>('llm.prices');
/** The prompt override layer. Bound when `DB` is bound. */
export const LLM_PROMPT_OVERRIDES = token<PromptOverrides>('llm.prompts.overrides');
/** The reader of `llm_calls` for the console. Bound when `DB` is bound. */
export const LLM_CALLS = token<CallLog>('llm.calls');

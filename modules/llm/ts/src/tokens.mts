import { token } from '@launchwrighthq/kernel';
import type { LedgerSink } from './services/ledger.mts';
import type { LlmManager } from './services/manager.mts';

/** The llm service. */
export const LLM = token<LlmManager>('llm');
/** Where ledger rows go. `@launchwrighthq/llm/store` binds `DbLedger`; a project binds its own sink to replace it. */
export const LLM_LEDGER = token<LedgerSink>('llm.ledger');

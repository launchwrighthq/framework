import { token } from '@launchwrighthq/kernel';
import type { LedgerSink } from './services/ledger.mts';
import type { LlmManager } from './services/manager.mts';
import type { AnswerCheck, ChainWalk, FailoverPolicy } from './services/policies.mts';

/** The llm service. */
export const LLM = token<LlmManager>('llm');
/** Where ledger rows go. `@launchwrighthq/llm/store` binds `DbLedger`; a project binds its own sink to replace it. */
export const LLM_LEDGER = token<LedgerSink>('llm.ledger');
/** What follows a failed attempt. `llmProvider` binds `defaultFailover`; a project binds or decorates its own. */
export const LLM_FAILOVER = token<FailoverPolicy>('llm.failover');
/** The built-in check of each chat answer. `llmProvider` binds `defaultAnswerCheck`. */
export const LLM_ANSWER_CHECK = token<AnswerCheck>('llm.answer-check');
/** The links that a call tries, in order. `llmProvider` binds `defaultChainWalk`. */
export const LLM_CHAIN_WALK = token<ChainWalk>('llm.chain-walk');

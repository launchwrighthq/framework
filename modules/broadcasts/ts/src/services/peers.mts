// The optional peer `llm` of broadcasts. `llm-peer.mjs` holds the import, and the interface lists
// only the members that broadcasts reads, so a project without `llm` type-checks the broadcasts
// sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { optionalPeer, type Token } from '@launchwrighthq/kernel';
import { importLlm } from './llm-peer.mjs';
import type { TranslatorLlm } from './translate.mts';

const LLM_PEER = '@launchwrighthq/llm';

/** The members of `@launchwrighthq/llm` that broadcasts reads. */
export interface LlmPeer {
  readonly LLM: Token<TranslatorLlm>;
}

/** `@launchwrighthq/llm`, or undefined when it is not installed. */
export function llmPeer(): Promise<LlmPeer | undefined> {
  return optionalPeer<LlmPeer>(LLM_PEER, importLlm);
}

// The optional peer `llm` of broadcasts. It loads through `optionalPeer` with a variable specifier,
// and the interface lists only the members that broadcasts reads, so a project without `llm`
// type-checks the broadcasts sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { TranslatorLlm } from './translate.mts';

const LLM_PEER = '@launchwrighthq/llm';

/** The members of `@launchwrighthq/llm` that broadcasts reads. */
export interface LlmPeer {
  readonly LLM: Token<TranslatorLlm>;
}

/** `@launchwrighthq/llm`, or undefined when it is not installed. */
export function llmPeer(): Promise<LlmPeer | undefined> {
  return optionalPeer<LlmPeer>(LLM_PEER, () => import(/* @vite-ignore */ LLM_PEER));
}

// The local interface of the optional peer `llm` of i18n. The typecheck assigns the real llm
// module to it, so an llm change that breaks the translation run fails the gate.
import { describe, expect, it } from 'vitest';
import { LLM_PACKAGE, type LlmModule } from '../../../src/services/llm.mts';

describe('LlmModule', () => {
  it('matches the real llm module that LLM_PACKAGE names', async () => {
    const llm: LlmModule = await import('@launchwrighthq/llm');
    expect([LLM_PACKAGE, llm.LLM.name, typeof llm.PromptLibrary]).toEqual(['@launchwrighthq/llm', 'llm', 'function']);
  });
});

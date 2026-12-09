// The local interface of the optional peer `llm` of broadcasts. The typecheck assigns the real llm
// module to it, so an llm change that breaks the translation draft fails the gate.
import { describe, expect, it } from 'vitest';
import type { LlmPeer } from '../../../src/services/peers.mts';

describe('the optional peer interface of broadcasts', () => {
  it('matches the real llm module with LlmPeer', async () => {
    const llm: LlmPeer = await import('@launchwrighthq/llm');
    expect(llm.LLM.name).toBe('llm');
  });
});

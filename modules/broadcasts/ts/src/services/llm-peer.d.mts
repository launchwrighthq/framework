import type { LlmPeer } from './peers.mts';

/** Imports `@launchwrighthq/llm`. Rejects when it is not installed. */
export function importLlm(): Promise<LlmPeer>;

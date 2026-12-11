// The max_tokens of a call that sets none, and its warning on a model that thinks on every call.
import { describe, expect, it } from 'vitest';
import type { Attempt } from '../../../src/services/attempt-types.mts';
import { MaxTokensDefault } from '../../../src/services/max-tokens.mts';
import { buildProfile } from '../../../src/services/profiles.mts';
import { llmConfig } from '../../../src/index.mts';

function attempt(model: string, profile: Record<string, unknown> = {}): Attempt {
  const cfg = llmConfig.parse({ profiles: { p: { driver: 'anthropic', ...profile } } }).profiles['p'];
  if (!cfg) throw new Error('the config has no profile p');
  return { profile: buildProfile('p', cfg), link: { profile: 'p', model: null, flags: [] }, model, apiKey: undefined, position: 0, attempt: 1, signal: undefined };
}

function logger() {
  const warned: Array<{ msg: string; fields: unknown }> = [];
  const log = { debug: () => undefined, info: () => undefined, warn: (msg: string, fields?: unknown) => void warned.push({ msg, fields }), error: () => undefined, child: () => log };
  return { log, warned };
}

describe('MaxTokensDefault', () => {
  it('gives the default to a call when neither the request nor the profile sets maxTokens', () => {
    expect(new MaxTokensDefault(9000, undefined).of('summarize', undefined, attempt('claude-opus-4-8'))).toBe(9000);
  });

  it('keeps the request value and leaves a profile ceiling to the driver', () => {
    const d = new MaxTokensDefault(9000, undefined);
    expect(d.of('summarize', 500, attempt('claude-opus-4-8'))).toBe(500);
    expect(d.of('summarize', undefined, attempt('claude-opus-4-8', { maxTokens: 2000 }))).toBeUndefined();
  });

  it('warns once per task when the default meets a model that always thinks', () => {
    const { log, warned } = logger();
    const d = new MaxTokensDefault(4096, log);
    d.of('summarize', undefined, attempt('claude-opus-5-5'));
    d.of('summarize', undefined, attempt('claude-opus-5-5'));
    d.of('translate', undefined, attempt('claude-opus-5-5'));
    d.of('classify', undefined, attempt('claude-opus-4-8'));
    expect(warned.map((w) => (w.fields as { task: string }).task)).toEqual(['summarize', 'translate']);
    expect(warned[0]?.fields).toMatchObject({ profile: 'p', model: 'claude-opus-5-5', maxTokens: 4096 });
  });
});

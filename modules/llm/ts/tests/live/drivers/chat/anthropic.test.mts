// Live checks of the `anthropic` chat driver on Claude Opus 5.5. Each call bills real tokens.
// `lw test --live anthropic --record` writes the redacted exchanges to fixtures/http/anthropic/.
import { fileURLToPath } from 'node:url';
import { live, liveEnv, liveRecorder } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { AnthropicChatDriver } from '../../../../src/drivers/chat/anthropic.mts';
import { assistantMessage, type ChatMessage, type ToolDef } from '../../../../src/drivers/chat/contract.mts';
import type { DriverProfile } from '../../../../src/services/types.mts';

const MODEL = 'claude-opus-5-5';
const KEY = 'LLM_ANTHROPIC_API_KEY';
const ROOT = fileURLToPath(new URL('../../../../..', import.meta.url));

const WEATHER: ToolDef = {
  name: 'get_weather',
  description: 'The current weather of a city.',
  parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
};
const SUBMIT: ToolDef = {
  name: 'submit_answer',
  description: 'Submits the final answer of a puzzle and says whether it is correct.',
  parameters: { type: 'object', properties: { value: { type: 'integer' } }, required: ['value'] },
};

function recorded(name: string, extra: Partial<DriverProfile> = {}) {
  const recorder = liveRecorder('anthropic', name, { root: ROOT, keys: [KEY] });
  const profile: DriverProfile = { name: 'anthropic', timeoutMs: 120_000, bindsSchema: true, alwaysThinks: false, noTemperature: true, fetch: recorder.fetch, ...extra };
  return { recorder, driver: new AnthropicChatDriver(profile) };
}

live('anthropic')('AnthropicChatDriver on Claude Opus 5.5', () => {
  it('answers a required tool call with thinking off', async () => {
    const apiKey = liveEnv([KEY])[KEY];
    const { recorder, driver } = recorded('opus-5-5-required-tool-nothink');

    const res = await driver.chat({
      model: MODEL,
      apiKey,
      maxTokens: 1024,
      thinking: 'off',
      toolChoice: 'required',
      tools: [WEATHER],
      messages: [{ role: 'user', content: 'Is it raining in Paris right now?' }],
    });

    expect(res.stopReason).toBe('tool_use');
    expect(res.toolCalls.map((c) => c.name)).toContain('get_weather');
    await recorder.save();
  });

  it('accepts the second turn of a tool loop that replays its thinking blocks', async () => {
    const apiKey = liveEnv([KEY])[KEY];
    // The beta field replaces the `thinking` field of the driver, so it carries `adaptive` itself.
    const binding = { thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'error' } } };
    const { recorder, driver } = recorded('opus-5-5-tool-loop-replay', { providerOptions: { anthropic: binding } });
    const base = { model: MODEL, apiKey, maxTokens: 16_000, effort: 'max' as const, tools: [SUBMIT] };
    const messages: ChatMessage[] = [
      {
        role: 'user',
        content:
          'Find the smallest positive integer that leaves remainder 2 when divided by 3, remainder 3 when divided by 5 and remainder 4 when divided by 7. ' +
          'Work it out, then submit it with submit_answer. After the tool result, tell me the number in one sentence.',
      },
    ];

    const first = await driver.chat({ ...base, messages });
    expect(first.toolCalls.map((c) => c.name)).toEqual(['submit_answer']);
    expect(first.thinking?.length ?? 0, 'thinking blocks to replay').toBeGreaterThan(0);

    messages.push(assistantMessage(first), { role: 'tool', toolCallId: first.toolCalls[0]!.id, name: 'submit_answer', result: 'Correct.' });
    const second = await driver.chat({ ...base, messages });

    expect(second.stopReason).toBe('end');
    expect(second.text).toContain('53');
    await recorder.save();
  });
});

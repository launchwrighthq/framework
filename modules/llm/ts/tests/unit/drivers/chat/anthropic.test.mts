// The anthropic driver: tool results with parts, thinking blocks and the options per profile.
import { describe, expect, it } from 'vitest';
import { AnthropicChatDriver, buildAnthropicParams } from '../../../../src/drivers/chat/anthropic.mts';
import { type ChatCall, type ChatEvent, type ChatMessage, type DriverProfile } from '../../../../src/index.mts';
import { assistantMessage } from '../../../../src/drivers/chat/contract.mts';
import { OMIT } from '../../../../src/services/types.mts';
import { answering, http, profile } from '../../../support/recorded.mts';

const base: DriverProfile = { name: 'p', timeoutMs: 5_000, bindsSchema: true, alwaysThinks: false, noTemperature: false };
const PNG = 'iVBORw0KGgo=';
const call = (messages: ChatMessage[], extra: Partial<ChatCall> = {}): ChatCall => ({ model: 'm', apiKey: 'sk-secret', messages, ...extra });
const driver = () => new AnthropicChatDriver(profile('anthropic', 'anthropic'));
const TEXT_BLOCK = { type: 'text', text: 'Page.' };
const IMAGE_BLOCK = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } };
const toolMessage = (id: string, isError: boolean): ChatMessage => ({
  role: 'tool',
  toolCallId: id,
  name: 'shot',
  result: [
    { type: 'text', text: 'Page.' },
    { type: 'image', mediaType: 'image/png', data: PNG },
  ],
  isError,
});
const recorded = (name: string): any => http('anthropic').find((e) => e.name === name)?.response;
/** The thinking and signature deltas of a recorded event stream, joined. */
function streamedThought(sse: string): { text: string; signature: string } {
  const deltas = sse
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => JSON.parse(line.slice('data:'.length)).delta ?? {});
  const joined = (type: string, field: string) => deltas.filter((d) => d.type === type).map((d) => d[field]).join('');
  return { text: joined('thinking_delta', 'thinking'), signature: joined('signature_delta', 'signature') };
}
// The hand-written cases with a redacted block: no live answer returned one to record.
const THINKING = [
  { driver: 'anthropic', text: 'The user wants the weather.', signature: 'EqQBCkgIARABGAIiQL' },
  { driver: 'anthropic', redacted: 'EmwKAhgBEgy3va3pzix' },
];

describe('buildAnthropicParams', () => {
  it('sends a tool result with text and image parts inside the block', () => {
    const p = buildAnthropicParams(call([{ role: 'user', content: 'Look.' }, toolMessage('t1', false)]), base);
    expect(p['messages'][1]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [TEXT_BLOCK, IMAGE_BLOCK] }] });
  });

  it('moves the images of an error tool result after the run of results', () => {
    const p = buildAnthropicParams(
      call([{ role: 'user', content: 'Look.' }, toolMessage('t1', true), { role: 'tool', toolCallId: 't2', name: 'f', result: 'done' }]),
      base,
    );
    expect(p['messages'][1]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 't1', content: [TEXT_BLOCK], is_error: true },
        { type: 'tool_result', tool_use_id: 't2', content: 'done' },
        IMAGE_BLOCK,
      ],
    });
  });

  it('keeps a text tool result as a string with no error flag', () => {
    const p = buildAnthropicParams(call([{ role: 'user', content: 'Go.' }, { role: 'tool', toolCallId: 't1', name: 'f', result: 'done' }]), base);
    expect(p['messages'][1].content).toEqual([{ type: 'tool_result', tool_use_id: 't1', content: 'done' }]);
  });

  it('counts a cache mark in a tool result as a breakpoint', () => {
    const parts = Array.from({ length: 5 }, (_, i) => ({ type: 'text' as const, text: `p${i}`, cache: '5m' as const }));
    expect(() => buildAnthropicParams(call([{ role: 'user', content: 'Go.' }, { role: 'tool', toolCallId: 't1', name: 'f', result: parts }]), base)).toThrow(
      expect.objectContaining({ kind: 'invalid_request' }),
    );
  });

  it('drops the thinking blocks of another driver', () => {
    const p = buildAnthropicParams(call([{ role: 'user', content: 'Hi.' }, { role: 'assistant', content: 'Hello.', thinking: [{ driver: 'gemini', text: 'x', signature: 's' }] }]), base);
    expect(p['messages'][1].content).toEqual([{ type: 'text', text: 'Hello.' }]);
  });

  it('merges the options of its profile last and removes OMIT', () => {
    const p = buildAnthropicParams(
      call([{ role: 'user', content: 'Hi.' }], {
        providerOptions: { anthropic: { top_k: 7 } },
        profileOptions: { main: { service_tier: OMIT, max_tokens: 99 }, other: { top_k: 1 } },
      }),
      { ...base, name: 'main', providerOptions: { anthropic: { top_k: 5, service_tier: 'x' } } },
    );
    expect(p).toMatchObject({ top_k: 7, max_tokens: 99 });
    expect(p).not.toHaveProperty('service_tier');
  });
});

describe('AnthropicChatDriver', () => {
  it('parses the signed thinking block of a recorded answer', async () => {
    const r = await driver().chat(call([{ role: 'user', content: '[case:thinking] Weather in Paris?' }]));
    const content = recorded('thinking').json.content;
    const thought = content.find((b: any) => b.type === 'thinking');
    const use = content.find((b: any) => b.type === 'tool_use');
    expect(r.thinking).toEqual([{ driver: 'anthropic', text: thought.thinking, signature: thought.signature }]);
    expect(r.toolCalls).toEqual([{ id: use.id, name: use.name, arguments: use.input }]);
  });

  it('streams a recorded thinking block with its joined signature', async () => {
    const events: ChatEvent[] = [];
    for await (const e of driver().stream(call([{ role: 'user', content: '[case:stream-thinking] Weather?' }]))) events.push(e);
    const last = events.at(-1);
    expect(last?.type === 'finish' ? last.result.thinking : undefined).toEqual([{ driver: 'anthropic', ...streamedThought(recorded('stream-thinking').sse) }]);
  });

  it('parses signed and redacted thinking blocks of an answer', async () => {
    const r = await driver().chat(call([{ role: 'user', content: '[case:redacted-thinking] Weather in Paris?' }]));
    expect(r.thinking).toEqual(THINKING);
    expect(r.text).toBe('I will look that up.');
    expect(r.toolCalls.map((c) => c.name)).toEqual(['get_weather']);
  });

  it('streams signed and redacted thinking blocks in order', async () => {
    const events: ChatEvent[] = [];
    for await (const e of driver().stream(call([{ role: 'user', content: '[case:stream-redacted-thinking] Weather?' }]))) events.push(e);
    const last = events.at(-1);
    expect(last?.type === 'finish' ? last.result.thinking : undefined).toEqual(THINKING);
  });

  it('sends the thinking blocks first in the next turn', async () => {
    const r = await driver().chat(call([{ role: 'user', content: '[case:redacted-thinking] Weather in Paris?' }]));
    const p = buildAnthropicParams(
      call([{ role: 'user', content: 'Weather in Paris?' }, assistantMessage(r), { role: 'tool', toolCallId: 'toolu_thinking1', name: 'get_weather', result: '18 C' }]),
      base,
    );
    expect(p['messages'][1].content).toEqual([
      { type: 'thinking', thinking: 'The user wants the weather.', signature: 'EqQBCkgIARABGAIiQL' },
      { type: 'redacted_thinking', data: 'EmwKAhgBEgy3va3pzix' },
      { type: 'text', text: 'I will look that up.' },
      { type: 'tool_use', id: 'toolu_thinking1', name: 'get_weather', input: { city: 'Paris' } },
    ]);
  });
});

describe('AnthropicChatDriver answers', () => {
  it('fails a message without content blocks as malformed', async () => {
    const driver = new AnthropicChatDriver(answering({ id: 'msg_1', type: 'message', role: 'assistant', model: 'm', stop_reason: 'end_turn', usage: {} }));
    await expect(driver.chat(call([{ role: 'user', content: 'Hi.' }]))).rejects.toMatchObject({ code: 'llm.malformed', message: expect.stringContaining('content') });
  });
});

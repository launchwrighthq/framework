// What each real driver sends and how it reads what is not in the contract suite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { redirectTrap, sweep } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { AnthropicChatDriver, BLOCK_BINDING_BETA, buildAnthropicParams } from '../../../src/drivers/chat/anthropic.mts';
import {
  type AssistantMessage,
  assistantMessage,
  buildGeminiBody,
  type ChatCall,
  type ChatEvent,
  type ChatResult,
  type DriverProfile,
  GeminiChatDriver,
  LlmError,
  OpenAiChatDriver,
  OpenAiCompatibleChatDriver,
} from '../../../src/index.mts';
import { loadExchanges, replay } from '../../../src/testing/index.mts';

const http = (name: string) => loadExchanges(fileURLToPath(new URL(`../../../../fixtures/http/${name}.json`, import.meta.url)));
const base: DriverProfile = { name: 'p', timeoutMs: 5_000, bindsSchema: true, alwaysThinks: false, noTemperature: false };
const call = (text: string, extra: Partial<ChatCall> = {}): ChatCall => ({ model: 'm', apiKey: 'sk-secret', messages: [{ role: 'user', content: text }], ...extra });

async function collect(events: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}

async function failure(p: Promise<unknown>): Promise<LlmError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LlmError);
  return err as LlmError;
}

interface RequestCase {
  model: string;
  alwaysThinks: boolean;
  noDisabledThinking?: boolean;
  noForcedTool?: boolean;
  effort?: ChatCall['effort'];
  thinking: NonNullable<ChatCall['thinking']>;
  toolChoice: NonNullable<ChatCall['toolChoice']>;
  thinkingField: unknown;
  toolChoiceField: unknown;
}

// The Python driver test reads the same file.
const REQUEST_CASES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../../../fixtures/anthropic-request-cases.json', import.meta.url)), 'utf8')) as { cases: RequestCase[] }).cases;

describe('buildAnthropicParams request cases', () => {
  it('sends the thinking and tool_choice fields that each model, effort and profile flag accepts', async () => {
    const tools = [{ name: 't', description: 'd', parameters: {} }];
    await sweep(REQUEST_CASES, (c) => {
      const { alwaysThinks, noDisabledThinking, noForcedTool } = c;
      const profile = { ...base, alwaysThinks, ...(noDisabledThinking === undefined ? {} : { noDisabledThinking }), ...(noForcedTool === undefined ? {} : { noForcedTool }) };
      const p = buildAnthropicParams(call('x', { model: c.model, thinking: c.thinking, toolChoice: c.toolChoice, tools, ...(c.effort ? { effort: c.effort } : {}) }), profile);
      expect(p['thinking'] ?? null).toEqual(c.thinkingField);
      expect(p['tool_choice'] ?? null).toEqual(c.toolChoiceField);
    });
  });
});

// The Python driver test reads the same file.
describe('anthropic server tool blocks and 1-hour cache writes', () => {
  const exchanges = http('anthropic-native-server-tool');
  const answer = exchanges.find((e) => e.name === 'server-tool-hand-written')?.response.json as {
    content: unknown[];
    usage: { cache_creation_input_tokens: number; cache_creation: { ephemeral_1h_input_tokens: number } };
  };
  const recorded = answer.content;

  it.each([
    ['chat', '[case:server-tool]'],
    ['stream', '[case:stream-server-tool]'],
  ] as const)('keeps the input of a server tool block and the 1-hour cache tokens of a %s answer', async (mode, ask) => {
    const d = new AnthropicChatDriver({ ...base, fetch: replay(exchanges).fetch });
    let res: ChatResult;
    if (mode === 'chat') res = await d.chat(call(ask));
    else {
      const finish = (await collect(d.stream(call(ask)))).at(-1);
      if (finish?.type !== 'finish') throw new Error('the stream has no finish event');
      res = finish.result;
    }
    expect(res.native).toEqual({ driver: 'anthropic', content: recorded });
    expect(res.usage).toMatchObject({ cacheWriteTokens: answer.usage.cache_creation_input_tokens, cacheWrite1hTokens: answer.usage.cache_creation.ephemeral_1h_input_tokens });
  });
});

describe('anthropic native content', () => {
  const exchanges = http('anthropic-native-interleaved');
  const recorded = (exchanges.find((e) => e.name === 'native-chat-hand-written')?.response.json as { content: unknown[] }).content;
  const tools = [{ name: 'get_weather', description: 'd', parameters: {} }];

  async function answer(d: AnthropicChatDriver, mode: 'chat' | 'stream', first: ChatCall): Promise<ChatResult> {
    if (mode === 'chat') return await d.chat(first);
    const finish = (await collect(d.stream(first))).at(-1);
    if (finish?.type !== 'finish') throw new Error('the stream has no finish event');
    return finish.result;
  }

  it.each(['chat', 'stream'] as const)('sends the blocks of a %s answer back in their order with their untrimmed text', async (mode) => {
    const r = replay(exchanges);
    const d = new AnthropicChatDriver({ ...base, fetch: r.fetch });
    const first = call(`[case:native-${mode}]`, { tools });
    const res = await answer(d, mode, first);
    expect(res.text).toBe('I will look that up.');
    expect(res.native).toEqual({ driver: 'anthropic', content: recorded });
    const toolCall = res.toolCalls[0];
    if (!toolCall) throw new Error('the answer has no tool call');
    const tool = { role: 'tool' as const, toolCallId: toolCall.id, name: toolCall.name, result: '[case:native-next]' };
    await d.chat({ ...first, messages: [...first.messages, assistantMessage(res), tool] });
    expect(r.requests[1]?.json.messages[1]).toEqual({ role: 'assistant', content: recorded });
  });

  it.each(['chat', 'stream'] as const)('sends the block binding beta header on a %s request that binds thinking blocks', async (mode) => {
    const r = replay(exchanges);
    const binding = { thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'error' } } };
    const d = new AnthropicChatDriver({ ...base, fetch: r.fetch, providerOptions: { anthropic: binding } });
    await answer(d, mode, call(`[case:native-${mode}]`, { tools }));
    expect(r.requests[0]?.headers['anthropic-beta']).toBe(BLOCK_BINDING_BETA);
    expect(r.requests[0]?.json.thinking).toEqual(binding.thinking);
  });

  it('sends no beta header on a request without a block binding', async () => {
    const r = replay(exchanges);
    const d = new AnthropicChatDriver({ ...base, fetch: r.fetch });
    await d.chat(call('[case:native-chat]', { tools, thinking: 'on' }));
    expect(r.requests[0]?.headers).not.toHaveProperty('anthropic-beta');
  });

  it.each(['chat', 'stream'] as const)('sends the recorded tool input of a %s answer after the caller edits its tool call', async (mode) => {
    const r = replay(exchanges);
    const d = new AnthropicChatDriver({ ...base, fetch: r.fetch });
    const first = call(`[case:native-${mode}]`, { tools });
    const res = await answer(d, mode, first);
    const toolCall = res.toolCalls[0];
    if (!toolCall) throw new Error('the answer has no tool call');
    toolCall.arguments['city'] = 'Lyon';
    const tool = { role: 'tool' as const, toolCallId: toolCall.id, name: toolCall.name, result: '[case:native-next]' };
    await d.chat({ ...first, messages: [...first.messages, assistantMessage(res), tool] });
    expect(r.requests[1]?.json.messages[1]).toEqual({ role: 'assistant', content: recorded });
  });

  it('joins the streamed citations into the citations of their text block', async () => {
    const cited = http('anthropic-native-citations');
    const deltas = (cited[0]?.response.sse ?? '')
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice('data: '.length)) as { delta?: { type: string; text?: string; citation?: unknown } })
      .flatMap((e) => (e.delta ? [e.delta] : []));
    const text = deltas.flatMap((x) => (x.type === 'text_delta' ? [x.text] : [])).join('');
    const citations = deltas.flatMap((x) => (x.type === 'citations_delta' ? [x.citation] : []));
    const d = new AnthropicChatDriver({ ...base, fetch: replay(cited).fetch });
    const res = await answer(d, 'stream', call('[case:native-citations]'));
    expect(citations).toHaveLength(2);
    expect(res.native).toEqual({ driver: 'anthropic', content: [{ type: 'text', text, citations }] });
  });

  it('rebuilds an assistant turn whose native content comes from another driver', () => {
    const turn: AssistantMessage = { role: 'assistant', content: 'Hi.', native: { driver: 'openai', content: [{ type: 'output_text', text: 'native only' }] } };
    const p = buildAnthropicParams(call('', { messages: [{ role: 'user', content: 'x' }, turn] }), base);
    expect(p['messages'][1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Hi.' }] });
  });

  it('rebuilds an anthropic native turn from its fields in the openai driver', () => {
    const fields: AssistantMessage = { role: 'assistant', content: 'Hi.', toolCalls: [{ id: 'c1', name: 't', arguments: { a: 1 } }] };
    const d = new OpenAiChatDriver(base);
    const rebuilt = d.buildBody(call('', { messages: [{ role: 'user', content: 'x' }, fields] }))['messages'];
    const withNative = d.buildBody(call('', { messages: [{ role: 'user', content: 'x' }, { ...fields, native: { driver: 'anthropic', content: [{ type: 'text', text: 'native only' }] } }] }))['messages'] as unknown[];
    expect(withNative).toEqual(rebuilt);
    const tc = fields.toolCalls?.[0];
    if (!tc) throw new Error('the turn has no tool call');
    expect(withNative[1]).toEqual({
      role: 'assistant',
      content: fields.content,
      tool_calls: [{ id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } }],
    });
  });
});

describe('anthropic', () => {
  it('builds the Messages body: cache breakpoints, thinking, effort, schema and providerOptions last', () => {
    const p = buildAnthropicParams(
      call('', {
        system: 'Be brief.',
        systemCache: '1h',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Doc.', cache: '5m' }] }],
        tools: [{ name: 't', description: 'd', parameters: { type: 'object' } }],
        toolChoice: 'required',
        thinking: 'off',
        effort: 'low',
        temperature: 0.3,
        schema: { schema: { type: 'object' } },
        schemaMode: 'bind',
        providerOptions: { anthropic: { metadata: { user_id: 'u1' } }, openai: { ignored: true } },
      }),
      { ...base, maxTokens: 1000 },
    );
    expect(p).toMatchObject({
      model: 'm',
      max_tokens: 1000,
      system: [{ type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral', ttl: '1h' } }],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Doc.', cache_control: { type: 'ephemeral' } }] }],
      tool_choice: { type: 'any' },
      thinking: { type: 'disabled' },
      output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object' } } },
      metadata: { user_id: 'u1' },
    });
    expect(p).not.toHaveProperty('temperature');
    expect(p).not.toHaveProperty('ignored');
  });

  it('never disables thinking or forces a tool on a profile that always thinks', () => {
    const p = buildAnthropicParams(call('x', { thinking: 'off', tools: [{ name: 't', description: 'd', parameters: {} }], toolChoice: 'required' }), { ...base, alwaysThinks: true });
    expect(p).not.toHaveProperty('thinking');
    expect(p['tool_choice']).toEqual({ type: 'auto' });
  });

  it('refuses more than four cache breakpoints as a caller error', () => {
    const parts = Array.from({ length: 4 }, (_, i) => ({ type: 'text' as const, text: `p${i}`, cache: '5m' as const }));
    expect(() => buildAnthropicParams(call('', { messages: [{ role: 'user', content: parts }], systemCache: '5m', system: 's' }), base)).toThrow(
      expect.objectContaining({ kind: 'invalid_request' }),
    );
  });

  it('sends the key in the authorization header (SDK 1.x), maps a billing error to failover and reports a refusal', async () => {
    const r = replay(http('anthropic'));
    const d = new AnthropicChatDriver({ ...base, fetch: r.fetch });
    expect((await failure(d.chat(call('[case:billing]')))).kind).toBe('billing');
    expect((await d.chat(call('[case:refusal]'))).stopReason).toBe('refusal');
    expect(r.requests[0]?.headers['authorization']).toBe('Bearer sk-secret');
    expect(r.requests[0]?.url).not.toContain('sk-secret');
  });

  it('reads usage with cache and thinking tokens, and streams tool calls', async () => {
    const d = new AnthropicChatDriver({ ...base, fetch: replay(http('anthropic')).fetch });
    expect((await d.chat(call('[case:text]'))).usage).toEqual({ inputTokens: 14, outputTokens: 11, cacheReadTokens: 2048, cacheWriteTokens: 0, cacheWrite1hTokens: 0, thinkingTokens: 0 });
    const events = await collect(d.stream(call('[case:stream-tools]', { tools: [{ name: 'get_weather', description: 'd', parameters: {} }] })));
    expect(events.filter((e) => e.type === 'tool-call')).toEqual([{ type: 'tool-call', call: { id: 'toolu_01FAKE000000000000000001', name: 'get_weather', arguments: { city: 'Paris' } } }]);
    const streamed = await collect(d.stream(call('[case:stream]')));
    expect(streamed.filter((e) => e.type === 'thinking')).toEqual([{ type: 'thinking', delta: 'Counting.' }]);
    const finish = streamed.at(-1);
    expect(finish).toMatchObject({ type: 'finish', result: { usage: { inputTokens: 15, outputTokens: 19, thinkingTokens: 6 } } });
  });

  it('refuses a call without a key', async () => {
    const d = new AnthropicChatDriver({ ...base, fetch: replay([]).fetch });
    expect((await failure(d.chat({ model: 'm', messages: [{ role: 'user', content: 'x' }] }))).kind).toBe('config');
  });

  it('refuses a redirect and sends the key to no other host', async () => {
    const trap = await redirectTrap();
    await failure(new AnthropicChatDriver({ ...base, baseUrl: trap.origin }).chat(call('x')));
    expect(trap.reached).toEqual([]);
  });
});

describe('openai', () => {
  it('builds the Chat Completions body with max_completion_tokens, a strict schema and providerOptions', () => {
    const d = new OpenAiChatDriver({ ...base, noTemperature: true });
    const body = d.buildBody(call('x', { schema: { name: 'answer', schema: { type: 'object' } }, schemaMode: 'bind', temperature: 1, effort: 'high', providerOptions: { openai: { seed: 3, api: 'chat' } } }));
    expect(body).toMatchObject({
      max_completion_tokens: 4096,
      response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: { type: 'object' }, strict: true } },
      reasoning_effort: 'high',
      seed: 3,
    });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('api');
  });

  it('asks for JSON in the prompt when the profile does not bind the schema', () => {
    const body = new OpenAiChatDriver(base).buildBody(call('x', { schema: { schema: { type: 'object' } }, schemaMode: 'prompt' }));
    expect(body['response_format']).toEqual({ type: 'json_object' });
    expect((body['messages'] as Array<{ role: string; content: string }>)[0]?.content).toContain('It must match this JSON schema');
  });

  it('reads cached tokens out of the input, and streams tool calls', async () => {
    const r = replay(http('openai'));
    const d = new OpenAiChatDriver({ ...base, fetch: r.fetch });
    expect((await d.chat(call('[case:text]'))).usage).toEqual({ inputTokens: 12, cacheReadTokens: 2048, outputTokens: 11, thinkingTokens: 0 });
    expect(r.requests[0]?.headers['authorization']).toBe('Bearer sk-secret');
    const events = await collect(d.stream(call('[case:stream-tools]')));
    expect(events.find((e) => e.type === 'tool-call')).toEqual({ type: 'tool-call', call: { id: 'call_s1', name: 'get_weather', arguments: { city: 'Paris' } } });
    expect(r.requests.at(-1)?.json).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  it('uses the Responses API when providerOptions.openai.api is responses', async () => {
    const r = replay(http('openai-responses'));
    const d = new OpenAiChatDriver({ ...base, fetch: r.fetch });
    const res = await d.chat(call('[case:text]', { system: 'Be brief.', effort: 'low', providerOptions: { openai: { api: 'responses', store: false } } }));
    expect(res.usage).toMatchObject({ inputTokens: 14, outputTokens: 30, thinkingTokens: 20 });
    expect(r.requests[0]?.url).toBe('https://api.openai.com/v1/responses');
    expect(r.requests[0]?.json).toMatchObject({ instructions: 'Be brief.', reasoning: { effort: 'low' }, store: false });
    expect(r.requests[0]?.json).not.toHaveProperty('api');
  });

  it('refuses a redirect and sends the bearer key to no other host', async () => {
    const trap = await redirectTrap();
    const err = await failure(new OpenAiChatDriver({ ...base, baseUrl: trap.origin }).chat(call('x')));
    expect(err.status).toBe(302);
    expect(trap.reached).toEqual([]);
  });
});

describe('openai-compatible', () => {
  it('needs a base URL, sends max_tokens, and switches thinking per host', () => {
    expect(() => new OpenAiCompatibleChatDriver(base)).toThrow(/needs baseUrl/);
    const deepseek = new OpenAiCompatibleChatDriver({ ...base, baseUrl: 'https://api.deepseek.com' });
    expect(deepseek.buildBody(call('x', { thinking: 'off', providerOptions: { openai: { api: 'responses' } } }))).toMatchObject({ max_tokens: 4096, thinking: { type: 'disabled' } });
    const router = new OpenAiCompatibleChatDriver({ ...base, baseUrl: 'https://openrouter.ai/api/v1' });
    expect(router.buildBody(call('x', { effort: 'max' }))).toMatchObject({ reasoning: { effort: 'high' } });
    const vllm = new OpenAiCompatibleChatDriver({ ...base, baseUrl: 'http://127.0.0.1:8000/v1' });
    const body = vllm.buildBody(call('x', { thinking: 'off', providerOptions: { 'openai-compatible': { chat_template_kwargs: { enable_thinking: false } } } }));
    expect(body).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
    expect(body).not.toHaveProperty('thinking');
  });

  it('streams the reasoning text of a deepseek host as thinking', async () => {
    const d = new OpenAiCompatibleChatDriver({ ...base, baseUrl: 'https://api.deepseek.com', fetch: replay(http('openai')).fetch });
    const events = await collect(d.stream(call('[case:stream]')));
    expect(events.filter((e) => e.type === 'thinking')).toEqual([{ type: 'thinking', delta: 'Counting.' }]);
  });
});

describe('gemini', () => {
  it('builds the generateContent body with a bound schema, thinking and full JSON schema tool parameters', () => {
    const body = buildGeminiBody(
      call('x', {
        system: 'Be brief.',
        schema: { schema: { type: 'object' } },
        schemaMode: 'bind',
        thinking: 'off',
        tools: [{ name: 't', description: 'd', parameters: { type: 'object', additionalProperties: false } }],
        toolChoice: 'required',
        providerOptions: { gemini: { safetySettings: [] } },
      }),
      base,
    );
    expect(body).toMatchObject({
      systemInstruction: { parts: [{ text: 'Be brief.' }] },
      generationConfig: { maxOutputTokens: 4096, responseMimeType: 'application/json', responseJsonSchema: { type: 'object' }, thinkingConfig: { thinkingBudget: 0 } },
      tools: [{ functionDeclarations: [{ name: 't', description: 'd', parametersJsonSchema: { type: 'object', additionalProperties: false } }] }],
      toolConfig: { functionCallingConfig: { mode: 'ANY' } },
      safetySettings: [],
    });
  });

  it('sends the key in a header, never in the URL, and reads a 400 for a bad key as auth', async () => {
    const r = replay(http('gemini'));
    const d = new GeminiChatDriver({ ...base, fetch: r.fetch });
    expect((await failure(d.chat(call('[case:bad-key]')))).kind).toBe('auth');
    expect(r.requests[0]?.headers['x-goog-api-key']).toBe('sk-secret');
    expect(r.requests[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/m:generateContent');
  });

  it('adds thought tokens to the output tokens and leaves cached tokens out of the input', async () => {
    const d = new GeminiChatDriver({ ...base, fetch: replay(http('gemini')).fetch });
    expect((await d.chat(call('[case:text]'))).usage).toEqual({ inputTokens: 12, cacheReadTokens: 2048, outputTokens: 51, thinkingTokens: 40 });
  });
});

// The contract suite of the chat driver kind. Its case names are in fixtures/contract/chat.cases.json,
// which the Python suite reads too. The HTTP status cases are data of that file (`chatStatus`).
//
// Each case puts a marker `[case:<name>]` in a user message of the request.
// A real driver runs the suite against recorded HTTP fixtures that match on the marker. The fake
// driver reads the same markers: `[case:status-NNN]` throws the LlmError of status NNN, and
// `[case:blank]` gives an empty answer.
import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { CHAT_SPEC_VERSION, type ChatCall, type ChatDriver, type ChatEvent } from '../drivers/chat/contract.mts';
import { LlmError, type LlmErrorKind } from '../services/errors.mts';

/** The model and key that every contract call sends. Fixtures do not check them. */
export const CONTRACT_MODEL = 'contract-model';
export const CONTRACT_KEY = 'contract-key';

/** A 1x1 PNG, base64. */
export const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const WEATHER_TOOL = {
  name: 'get_weather',
  description: 'The current weather of a city.',
  parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false },
};

const ANSWER_SCHEMA = {
  name: 'answer',
  schema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false },
};

/** The error statuses that every driver maps, and the kind of each. */
export const STATUS_CASES: Array<[number, LlmErrorKind]> = [
  [429, 'rate_limit'],
  [400, 'invalid_request'],
  [401, 'auth'],
  [500, 'server'],
];

function call(text: string, extra: Partial<ChatCall> = {}): ChatCall {
  return { model: CONTRACT_MODEL, apiKey: CONTRACT_KEY, messages: [{ role: 'user', content: text }], maxTokens: 256, ...extra };
}

async function failure(p: Promise<unknown>): Promise<LlmError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LlmError);
  return err as LlmError;
}

async function collect(events: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}

/** The data case of one HTTP status in the cases file: the facts of the LlmError that the call gives. */
async function chatStatus(d: ChatDriver, input: unknown): Promise<Record<string, unknown>> {
  const { status } = input as { status: number };
  const err = await failure(d.chat(call(`[case:status-${status}] Hello.`)));
  return { kind: err.kind, status: err.status, retryAfterMs: err.retryAfterMs, keyInMessage: err.message.includes(CONTRACT_KEY) };
}

/** The contract suite of the `chat` driver kind. */
export const chatContract = defineContract<ChatDriver>('chat', CHAT_SPEC_VERSION, [
  {
    name: 'a text answer has text, usage and the model',
    async run(d) {
      const r = await d.chat(call('[case:text] Say hello.'));
      expect(r.text.length).toBeGreaterThan(0);
      expect(r.text).toBe(r.text.trim());
      expect(r.stopReason).toBe('end');
      expect(r.toolCalls).toEqual([]);
      expect(r.usage.inputTokens).toBeGreaterThan(0);
      expect(r.usage.outputTokens).toBeGreaterThan(0);
      expect(r.model.length).toBeGreaterThan(0);
    },
  },
  {
    name: 'a required tool gives a tool call with parsed arguments',
    async run(d) {
      if (!d.supports('tools')) return;
      const r = await d.chat(call('[case:tools] What is the weather in Paris?', { tools: [WEATHER_TOOL], toolChoice: 'required' }));
      expect(r.stopReason).toBe('tool_use');
      expect(r.toolCalls).toHaveLength(1);
      expect(r.toolCalls[0]?.name).toBe('get_weather');
      expect(typeof r.toolCalls[0]?.id).toBe('string');
      expect(typeof r.toolCalls[0]?.arguments['city']).toBe('string');
    },
  },
  {
    name: 'a tool result goes back and the model answers',
    async run(d) {
      if (!d.supports('tools')) return;
      const r = await d.chat({
        model: CONTRACT_MODEL,
        apiKey: CONTRACT_KEY,
        tools: [WEATHER_TOOL],
        messages: [
          { role: 'user', content: '[case:tool-result] What is the weather in Paris?' },
          { role: 'assistant', content: '', toolCalls: [{ id: 'call_1', name: 'get_weather', arguments: { city: 'Paris' } }] },
          { role: 'tool', toolCallId: 'call_1', name: 'get_weather', result: '{"temp_c":18,"sky":"clear"}' },
        ],
      });
      expect(r.text.length).toBeGreaterThan(0);
      expect(r.stopReason).toBe('end');
    },
  },
  {
    name: 'a tool result with an image and an error flag goes back, or fails as unsupported',
    async run(d) {
      if (!d.supports('tools')) return;
      const run = d.chat({
        model: CONTRACT_MODEL,
        apiKey: CONTRACT_KEY,
        tools: [WEATHER_TOOL],
        messages: [
          { role: 'user', content: '[case:tool-parts] What is the weather in Paris?' },
          { role: 'assistant', content: '', toolCalls: [{ id: 'call_1', name: 'get_weather', arguments: { city: 'Paris' } }] },
          {
            role: 'tool',
            toolCallId: 'call_1',
            name: 'get_weather',
            result: [
              { type: 'text', text: 'The page shows a weather map.' },
              { type: 'image', mediaType: 'image/png', data: TINY_PNG },
            ],
            isError: true,
          },
        ],
      });
      if (!d.supports('vision')) {
        expect((await failure(run)).kind).toBe('unsupported');
        return;
      }
      const r = await run;
      expect(r.text.length).toBeGreaterThan(0);
      expect(r.stopReason).toBe('end');
    },
  },
  {
    name: 'a schema answer is JSON that matches the schema',
    async run(d) {
      if (!d.supports('schema')) return;
      const r = await d.chat(call('[case:schema] Name the capital of France.', { schema: ANSWER_SCHEMA, schemaMode: 'bind' }));
      const parsed = JSON.parse(r.text) as { answer?: unknown };
      expect(typeof parsed.answer).toBe('string');
    },
  },
  {
    name: 'an image part is accepted',
    async run(d) {
      if (!d.supports('vision')) return;
      const r = await d.chat({
        model: CONTRACT_MODEL,
        apiKey: CONTRACT_KEY,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', mediaType: 'image/png', data: TINY_PNG },
              { type: 'text', text: '[case:vision] What colour is this image?' },
            ],
          },
        ],
      });
      expect(r.text.length).toBeGreaterThan(0);
    },
  },
  {
    name: 'a stream yields text deltas and ends with finish',
    async run(d) {
      if (!d.supports('stream')) return;
      const events = await collect(d.stream(call('[case:stream] Count to three.')));
      const deltas = events.filter((e): e is Extract<ChatEvent, { type: 'text' }> => e.type === 'text');
      expect(deltas.length).toBeGreaterThan(1);
      const last = events.at(-1);
      expect(last?.type).toBe('finish');
      if (last?.type !== 'finish') return;
      expect(deltas.map((e) => e.delta).join('').trim()).toBe(last.result.text);
      expect(last.result.usage.outputTokens).toBeGreaterThan(0);
      expect(events.filter((e) => e.type === 'finish')).toHaveLength(1);
    },
  },
  {
    name: 'a blank answer comes back as empty text, not an error',
    async run(d) {
      const r = await d.chat(call('[case:blank] Say nothing.'));
      expect(r.text).toBe('');
      expect(r.toolCalls).toEqual([]);
    },
  },
  {
    name: 'a stream error before the first delta fails with LlmError',
    async run(d) {
      if (!d.supports('stream')) return;
      const err = await failure(collect(d.stream(call('[case:status-500] Hello.'))));
      expect(err.kind).toBe('server');
    },
  },
  {
    name: 'the model list gives model ids',
    async run(d) {
      if (!d.supports('models') || !d.listModels) return;
      const models = await d.listModels({ apiKey: CONTRACT_KEY });
      expect(models.length).toBeGreaterThan(0);
      for (const m of models) expect(typeof m).toBe('string');
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/chat.cases.json'), data: chatStatus });

// The anthropic chat driver: the Messages API through the official SDK (@anthropic-ai/sdk).
import Anthropic from '@anthropic-ai/sdk';
import { BaseDriver } from '@launchwrighthq/kernel';
import { anthropicAnswer, checkAnswer } from '../../services/answers.mts';
import { asLlmError, kindOfStatus, LlmError, retryAfterMsOf } from '../../services/errors.mts';
import { modelData, refusesDisabledThinking } from '../../services/model-data.mts';
import { listsModel } from '../../services/model-match.mts';
import { type DriverProfile, mergedOptions, withoutOmit } from '../../services/types.mts';
import {
  CHAT_SPEC_VERSION,
  type CacheTtl,
  type ChatCall,
  type ChatDriver,
  type ChatEvent,
  type ChatMessage,
  type ChatResult,
  clampMaxTokens,
  type ContentPart,
  type StopReason,
  systemWithSchema,
  type ThinkingBlock,
  type ToolCall,
  type ToolMessage,
} from './contract.mts';

/** The default base URL. The driver passes it to the SDK, so the SDK does not read ANTHROPIC_BASE_URL. */
export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
/** The most cache breakpoints in one request, the system prompt included. */
export const MAX_CACHE_BREAKPOINTS = 4;

/** The efforts at which a model of `noDisabledThinkingAboveHigh` of `fixtures/models.json` refuses disabled thinking. */
const ABOVE_HIGH = new Set(['xhigh', 'max']);

/**
 * True when the call must send no disabled thinking: `alwaysThinks`, else the profile flag
 * `noDisabledThinking`, else the lists of `fixtures/models.json` (with the effort of the call).
 */
function disabledThinkingRefused(call: ChatCall, profile: DriverProfile): boolean {
  if (refusesDisabledThinking(profile, call.model)) return true;
  if (profile.noDisabledThinking === false) return false;
  return ABOVE_HIGH.has(call.effort ?? '') && listsModel(modelData.anthropic.noDisabledThinkingAboveHigh, call.model);
}

/** The beta that `thinking.block_binding` needs: without it the API answers HTTP 400 "Extra inputs are not permitted". */
export const BLOCK_BINDING_BETA = 'thinking-binding-controls-2026-08-01';

/** The SDK request options of a body: the abort signal, and the beta header when the body binds thinking blocks. */
export function requestOptions(params: Record<string, any>, signal?: AbortSignal): { signal?: AbortSignal; headers?: Record<string, string> } {
  return {
    ...(signal ? { signal } : {}),
    ...(params['thinking']?.block_binding !== undefined ? { headers: { 'anthropic-beta': BLOCK_BINDING_BETA } } : {}),
  };
}

const cacheControl = (ttl: CacheTtl): Record<string, string> => (ttl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' });

function userContent(content: string | ContentPart[]): unknown {
  if (typeof content === 'string') return content;
  return content.map((p) => {
    const block: Record<string, unknown> =
      p.type === 'image' ? { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.data } } : { type: 'text', text: p.text };
    if (p.cache) block['cache_control'] = cacheControl(p.cache);
    return block;
  });
}

function thinkingBlock(b: ThinkingBlock): Record<string, unknown> {
  if (b.redacted !== undefined) return { type: 'redacted_thinking', data: b.redacted };
  return { type: 'thinking', thinking: b.text ?? '', signature: b.signature ?? '' };
}

/**
 * The `tool_result` block of a tool message, and the blocks that go after the run of tool results.
 * The Messages API takes only text in an error tool result (HTTP 400 "all content must be type
 * `text` if `is_error` is true"), so the image parts of an error result go after the run.
 */
function toolResult(m: ToolMessage): { block: Record<string, unknown>; after: unknown[] } {
  const parts = m.isError && typeof m.result !== 'string' ? m.result : undefined;
  const content = parts ? userContent(parts.filter((p) => p.type === 'text')) : userContent(m.result);
  const after = parts ? (userContent(parts.filter((p) => p.type === 'image')) as unknown[]) : [];
  return { block: { type: 'tool_result', tool_use_id: m.toolCallId, content, ...(m.isError ? { is_error: true } : {}) }, after };
}

/**
 * Neutral messages to Messages API messages. Consecutive tool results share one user message, the
 * tool result blocks first. An assistant message with anthropic native content sends it unchanged.
 * Any other assistant message sends its anthropic thinking blocks first and drops those of other
 * drivers.
 */
export function toAnthropicMessages(messages: ChatMessage[]): any[] {
  const out: any[] = [];
  let run: { results: number; content: unknown[] } | undefined;
  for (const m of messages) {
    if (m.role !== 'tool') run = undefined;
    if (m.role === 'user') {
      out.push({ role: 'user', content: userContent(m.content) });
    } else if (m.role === 'assistant' && m.native?.driver === 'anthropic') {
      out.push({ role: 'assistant', content: m.native.content });
    } else if (m.role === 'assistant') {
      const blocks: any[] = (m.thinking ?? []).filter((b) => b.driver === 'anthropic').map(thinkingBlock);
      if (m.content) blocks.push({ type: 'text', text: m.content });
      for (const tc of m.toolCalls ?? []) blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments });
      out.push({ role: 'assistant', content: blocks });
    } else {
      const { block, after } = toolResult(m);
      if (!run) {
        run = { results: 0, content: [] };
        out.push({ role: 'user', content: run.content });
      }
      run.content.splice(run.results++, 0, block);
      run.content.push(...after);
    }
  }
  return out;
}

function cacheMarks(messages: ChatMessage[]): CacheTtl[] {
  const out: CacheTtl[] = [];
  for (const m of messages) {
    const parts = m.role === 'user' ? m.content : m.role === 'tool' ? m.result : '';
    if (typeof parts === 'string') continue;
    for (const p of parts) if (p.cache) out.push(p.cache);
  }
  return out;
}

/**
 * The Messages API body of a call. Rules:
 * - No `temperature`: the SDK sends API version 2026-10-21, which refuses sampling parameters.
 * - `thinking: 'on'` sends adaptive thinking; `off` sends disabled thinking, except when
 *   `disabledThinkingRefused`. `effort` goes to `output_config.effort`.
 * - A required tool choice is `any`, or `auto` on a profile that `alwaysThinks` or to a model of
 *   `noForcedTool` (the profile flag, else the model file). The answer check then fails an answer
 *   with no tool call.
 * - A bound schema goes to `output_config.format`.
 * - `providerOptions.anthropic` is merged last, over every other field, then `profileOptions` of
 *   the profile name. An `OMIT` value removes its key.
 */
export function buildAnthropicParams(call: ChatCall, profile: DriverProfile): Record<string, any> {
  const params: Record<string, any> = {
    model: call.model,
    max_tokens: clampMaxTokens(call.maxTokens, profile.maxTokens),
    messages: toAnthropicMessages(call.messages),
  };
  const system = systemWithSchema(call);
  const marks = cacheMarks(call.messages);
  if (marks.length + (call.systemCache ? 1 : 0) > MAX_CACHE_BREAKPOINTS) {
    throw new LlmError(
      { kind: 'invalid_request', driver: 'anthropic', profile: profile.name, model: call.model },
      `The request has ${marks.length + (call.systemCache ? 1 : 0)} cache breakpoints; the Messages API takes at most ${MAX_CACHE_BREAKPOINTS}.`,
    );
  }
  if (system) {
    params['system'] = [{ type: 'text', text: system, ...(call.systemCache ? { cache_control: cacheControl(call.systemCache) } : {}) }];
  }
  if (call.tools?.length) {
    params['tools'] = call.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    const forcedToolRefused = profile.alwaysThinks || (profile.noForcedTool ?? listsModel(modelData.anthropic.noForcedTool, call.model));
    if (call.toolChoice === 'required') params['tool_choice'] = forcedToolRefused ? { type: 'auto' } : { type: 'any' };
    if (call.toolChoice === 'none') params['tool_choice'] = { type: 'none' };
  }
  if (call.thinking === 'on') params['thinking'] = { type: 'adaptive' };
  if (call.thinking === 'off' && !disabledThinkingRefused(call, profile)) params['thinking'] = { type: 'disabled' };
  const output: Record<string, unknown> = {};
  if (call.effort) output['effort'] = call.effort;
  if (call.schema && call.schemaMode === 'bind') output['format'] = { type: 'json_schema', schema: call.schema.schema };
  if (Object.keys(output).length > 0) params['output_config'] = output;
  return withoutOmit({ ...params, ...mergedOptions(profile, call, 'anthropic') });
}

function mapStop(reason: string | null | undefined): StopReason {
  if (reason === 'tool_use') return 'tool_use';
  if (reason === 'max_tokens') return 'max_tokens';
  if (reason === 'end_turn' || reason === 'stop_sequence') return 'end';
  if (reason === 'refusal') return 'refusal';
  return 'other';
}

function usageOf(u: any): ChatResult['usage'] {
  const usage: ChatResult['usage'] = {};
  if (typeof u?.input_tokens === 'number') usage.inputTokens = u.input_tokens;
  if (typeof u?.output_tokens === 'number') usage.outputTokens = u.output_tokens;
  if (typeof u?.cache_read_input_tokens === 'number') usage.cacheReadTokens = u.cache_read_input_tokens;
  if (typeof u?.cache_creation_input_tokens === 'number') usage.cacheWriteTokens = u.cache_creation_input_tokens;
  if (typeof u?.cache_creation?.ephemeral_1h_input_tokens === 'number') usage.cacheWrite1hTokens = u.cache_creation.ephemeral_1h_input_tokens;
  if (typeof u?.output_tokens_details?.thinking_tokens === 'number') usage.thinkingTokens = u.output_tokens_details.thinking_tokens;
  return usage;
}

/** The ThinkingBlock of a `thinking` or `redacted_thinking` content block, else undefined. */
function thinkingOf(block: any): ThinkingBlock | undefined {
  if (block?.type === 'thinking') return { driver: 'anthropic', text: block.thinking ?? '', ...(block.signature ? { signature: block.signature } : {}) };
  if (block?.type === 'redacted_thinking') return { driver: 'anthropic', redacted: block.data ?? '' };
  return undefined;
}

/**
 * A Messages API response to a ChatResult. Thinking blocks carry no answer text and go to
 * `thinking`. `native` holds a copy of every content block as the API sent it, so an edit of
 * `toolCalls` does not change the turn that goes back.
 */
export function parseAnthropicMessage(res: any, requested: string): ChatResult {
  let text = '';
  const toolCalls: ToolCall[] = [];
  const thinking: ThinkingBlock[] = [];
  for (const block of res.content ?? []) {
    const thought = thinkingOf(block);
    if (block.type === 'text') text += block.text;
    else if (block.type === 'tool_use') toolCalls.push({ id: block.id, name: block.name, arguments: (block.input ?? {}) as Record<string, unknown> });
    else if (thought) thinking.push(thought);
  }
  const meta: Record<string, unknown> = { id: res.id };
  if (res.stop_details) meta['stopDetails'] = res.stop_details;
  return {
    text: text.trim(),
    toolCalls,
    stopReason: mapStop(res.stop_reason),
    usage: usageOf(res.usage),
    model: res.model ?? requested,
    providerMetadata: { anthropic: meta },
    ...(thinking.length ? { thinking } : {}),
    native: { driver: 'anthropic', content: structuredClone(res.content ?? []) },
  };
}

/** An SDK error to an LlmError. A billing error goes to the next link, whatever its status. */
export function mapAnthropicError(err: unknown, facts: { profile: string; model?: string }, signal?: AbortSignal): LlmError {
  if (err instanceof LlmError) return err;
  const base = { driver: 'anthropic', ...facts };
  if (err instanceof Anthropic.APIUserAbortError) return asLlmError(err, base, signal);
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new LlmError({ ...base, kind: 'timeout' }, `anthropic did not answer in time: ${err.message}`, { cause: err });
  if (err instanceof Anthropic.APIConnectionError) return new LlmError({ ...base, kind: 'network' }, `anthropic could not be reached: ${err.message}`, { cause: err });
  if (err instanceof Anthropic.APIError && typeof err.status === 'number') {
    const body = JSON.stringify(err.error ?? {});
    const kind = err.type === 'billing_error' ? 'billing' : kindOfStatus(err.status, body);
    const retryAfterMs = retryAfterMsOf(err.headers);
    return new LlmError(
      { ...base, kind, status: err.status, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) },
      `anthropic answered HTTP ${err.status}: ${err.apiMessage ?? err.message}`,
      { cause: err },
    );
  }
  return asLlmError(err, base, signal);
}

/** The Messages API chat driver. One instance serves one profile. The SDK does no retries: the service retries. */
export class AnthropicChatDriver extends BaseDriver implements ChatDriver {
  constructor(private readonly profile: DriverProfile) {
    super('anthropic', CHAT_SPEC_VERSION, ['tools', 'vision', 'schema', 'stream', 'thinking', 'cache', 'models']);
  }

  private client(apiKey: string | undefined, model?: string): Anthropic {
    if (!apiKey) {
      throw new LlmError({ kind: 'config', driver: 'anthropic', profile: this.profile.name, ...(model ? { model } : {}) }, `Profile "${this.profile.name}" has no API key: set its keyRef.`);
    }
    // Every option is explicit, so the SDK reads no key and no base URL from the environment.
    return new Anthropic({
      apiKey,
      authToken: null,
      baseURL: this.profile.baseUrl ?? ANTHROPIC_BASE_URL,
      maxRetries: 0,
      timeout: this.profile.timeoutMs,
      // A 3xx is never followed, so the API key reaches no other host. The SDK throws on it.
      fetchOptions: { redirect: 'manual' },
      ...(this.profile.fetch ? { fetch: this.profile.fetch } : {}),
    });
  }

  async chat(call: ChatCall): Promise<ChatResult> {
    const facts = { profile: this.profile.name, model: call.model };
    try {
      const params = buildAnthropicParams(call, this.profile);
      const res = await this.client(call.apiKey, call.model).messages.create(params as any, requestOptions(params, call.signal));
      return parseAnthropicMessage(checkAnswer(anthropicAnswer, res, { driver: 'anthropic', ...facts }), call.model);
    } catch (err) {
      throw mapAnthropicError(err, facts, call.signal);
    }
  }

  async *stream(call: ChatCall): AsyncIterable<ChatEvent> {
    const facts = { profile: this.profile.name, model: call.model };
    let events: AsyncIterable<any>;
    try {
      const params = { ...buildAnthropicParams(call, this.profile), stream: true };
      events = (await this.client(call.apiKey, call.model).messages.create(params as any, requestOptions(params, call.signal))) as unknown as AsyncIterable<any>;
    } catch (err) {
      throw mapAnthropicError(err, facts, call.signal);
    }
    let text = '';
    let model = call.model;
    let id = '';
    let stop: string | null = null;
    let usage: any = {};
    const toolCalls: ToolCall[] = [];
    // The content blocks by index, rebuilt from the start events and their deltas, and the JSON text of each block input.
    const blocks = new Map<number, Record<string, any>>();
    const json = new Map<number, string>();
    try {
      for await (const e of events) {
        if (e.type === 'message_start') {
          model = e.message?.model ?? model;
          id = e.message?.id ?? id;
          usage = { ...e.message?.usage };
        } else if (e.type === 'content_block_start') {
          blocks.set(e.index, { ...e.content_block });
        } else if (e.type === 'content_block_delta') {
          if (e.delta?.type === 'input_json_delta') json.set(e.index, (json.get(e.index) ?? '') + e.delta.partial_json);
          const event = joinDelta(blocks.get(e.index) ?? {}, e.delta);
          if (event?.type === 'text') text += event.delta;
          if (event) yield event;
        } else if (e.type === 'content_block_stop') {
          const block = blocks.get(e.index);
          if (block && json.has(e.index)) block['input'] = parseToolJson(json.get(e.index) ?? '', facts);
          if (block?.['type'] === 'tool_use') {
            const tc: ToolCall = { id: block['id'], name: block['name'], arguments: structuredClone(block['input'] ?? {}) as Record<string, unknown> };
            toolCalls.push(tc);
            yield { type: 'tool-call', call: tc };
          }
        } else if (e.type === 'message_delta') {
          stop = e.delta?.stop_reason ?? stop;
          usage = { ...usage, ...Object.fromEntries(Object.entries(e.usage ?? {}).filter(([, v]) => v !== null && v !== undefined)) };
        }
      }
    } catch (err) {
      throw mapAnthropicError(err, facts, call.signal);
    }
    const content = [...blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b);
    const thinking = content.flatMap((b) => thinkingOf(b) ?? []);
    yield {
      type: 'finish',
      result: {
        text: text.trim(),
        toolCalls,
        stopReason: mapStop(stop),
        usage: usageOf(usage),
        model,
        providerMetadata: { anthropic: { id } },
        ...(thinking.length ? { thinking } : {}),
        native: { driver: 'anthropic', content },
      },
    };
  }

  async listModels(opts: { apiKey?: string; signal?: AbortSignal }): Promise<string[]> {
    const ids: string[] = [];
    try {
      for await (const m of this.client(opts.apiKey).models.list({ limit: 100 }, opts.signal ? { signal: opts.signal } : {})) ids.push(m.id);
    } catch (err) {
      throw mapAnthropicError(err, { profile: this.profile.name }, opts.signal);
    }
    return ids;
  }
}

/** Joins a text, thinking, signature or citation delta of a stream into its content block. Gives the event to yield, if any. */
function joinDelta(block: Record<string, any>, delta: any): ChatEvent | undefined {
  if (delta?.type === 'text_delta') {
    block['text'] = (block['text'] ?? '') + delta.text;
    return { type: 'text', delta: delta.text };
  }
  if (delta?.type === 'thinking_delta') {
    block['thinking'] = (block['thinking'] ?? '') + delta.thinking;
    return { type: 'thinking', delta: delta.thinking };
  }
  if (delta?.type === 'signature_delta') block['signature'] = (block['signature'] ?? '') + delta.signature;
  if (delta?.type === 'citations_delta') block['citations'] = [...(block['citations'] ?? []), delta.citation];
  return undefined;
}

function parseToolJson(json: string, facts: { profile: string; model?: string }): Record<string, unknown> {
  if (json.trim() === '') return {};
  try {
    return JSON.parse(json) as Record<string, unknown>;
  } catch (cause) {
    throw new LlmError({ kind: 'malformed', driver: 'anthropic', ...facts }, `anthropic streamed tool arguments that are not JSON: ${json.slice(0, 200)}`, { cause });
  }
}

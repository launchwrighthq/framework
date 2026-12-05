// The openai chat driver: Chat Completions, and the Responses API when `providerOptions.openai.api`
// is `responses`. The openai-compatible driver extends it with a required base URL.
import { BaseDriver } from '@launchwrighthq/kernel';
import { checkAnswer, completionAnswer, completionChunk, modelList, responsesAnswer, responsesEvent } from '../../services/answers.mts';
import { LlmError } from '../../services/errors.mts';
import { joinUrl, parseEventJson, readSse, send, sendJson } from '../../services/http.mts';
import { type DriverProfile, mergedOptions, withoutOmit } from '../../services/types.mts';
import {
  CHAT_SPEC_VERSION,
  type ChatCall,
  type ChatDriver,
  type ChatEvent,
  type ChatMessage,
  type ChatResult,
  clampMaxTokens,
  type ContentPart,
  type StopReason,
  splitToolImages,
  systemWithSchema,
  type ToolCall,
  toolText,
} from './contract.mts';

export const OPENAI_BASE_URL = 'https://api.openai.com/v1';

/** Keys of `providerOptions.<driver>` that steer the driver and do not go into the body. */
const STEERING_KEYS = new Set(['api']);

function contentOf(content: string | ContentPart[]): unknown {
  if (typeof content === 'string') return content;
  return content.map((p) => (p.type === 'image' ? { type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.data}` } } : { type: 'text', text: p.text }));
}

/**
 * Neutral messages to Chat Completions messages. A tool message holds the text of a tool result;
 * the images of a run of tool results go into one user message after the run.
 */
export function toChatCompletionsMessages(system: string | undefined, messages: ChatMessage[]): unknown[] {
  const out: unknown[] = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of splitToolImages(messages)) {
    if (m.role === 'user') out.push({ role: 'user', content: contentOf(m.content) });
    else if (m.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: m.content || null,
        ...(m.toolCalls?.length
          ? { tool_calls: m.toolCalls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } })) }
          : {}),
      });
    } else out.push({ role: 'tool', tool_call_id: m.toolCallId, content: toolText(m.result) });
  }
  return out;
}

/** Neutral messages to Responses API input items, with the tool images as in Chat Completions. */
export function toResponsesInput(messages: ChatMessage[]): unknown[] {
  const out: unknown[] = [];
  for (const m of splitToolImages(messages)) {
    if (m.role === 'user') {
      const content =
        typeof m.content === 'string'
          ? [{ type: 'input_text', text: m.content }]
          : m.content.map((p) => (p.type === 'image' ? { type: 'input_image', image_url: `data:${p.mediaType};base64,${p.data}` } : { type: 'input_text', text: p.text }));
      out.push({ role: 'user', content });
    } else if (m.role === 'assistant') {
      if (m.content) out.push({ role: 'assistant', content: m.content });
      for (const tc of m.toolCalls ?? []) out.push({ type: 'function_call', call_id: tc.id, name: tc.name, arguments: JSON.stringify(tc.arguments) });
    } else out.push({ type: 'function_call_output', call_id: m.toolCallId, output: toolText(m.result) });
  }
  return out;
}

function parseArgs(raw: string | undefined, driver: string): Record<string, unknown> {
  if (!raw || raw.trim() === '') return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch (cause) {
    throw new LlmError({ kind: 'malformed', driver }, `${driver} gave tool arguments that are not JSON: ${raw.slice(0, 200)}`, { cause });
  }
}

function mapFinish(finish: string | null | undefined): StopReason {
  if (finish === 'tool_calls' || finish === 'function_call') return 'tool_use';
  if (finish === 'length') return 'max_tokens';
  if (finish === 'stop') return 'end';
  if (finish === 'content_filter') return 'refusal';
  return 'other';
}

/** Chat Completions usage to Usage. `prompt_tokens` includes the cached tokens; `inputTokens` does not. */
export function completionsUsage(u: any): ChatResult['usage'] {
  const usage: ChatResult['usage'] = {};
  if (!u) return usage;
  const cached = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens;
  if (typeof u.prompt_tokens === 'number') usage.inputTokens = u.prompt_tokens - (typeof cached === 'number' ? cached : 0);
  if (typeof cached === 'number') usage.cacheReadTokens = cached;
  if (typeof u.completion_tokens === 'number') usage.outputTokens = u.completion_tokens;
  const reasoning = u.completion_tokens_details?.reasoning_tokens;
  if (typeof reasoning === 'number') usage.thinkingTokens = reasoning;
  return usage;
}

function responsesUsage(u: any): ChatResult['usage'] {
  const usage: ChatResult['usage'] = {};
  if (!u) return usage;
  const cached = u.input_tokens_details?.cached_tokens;
  if (typeof u.input_tokens === 'number') usage.inputTokens = u.input_tokens - (typeof cached === 'number' ? cached : 0);
  if (typeof cached === 'number') usage.cacheReadTokens = cached;
  if (typeof u.output_tokens === 'number') usage.outputTokens = u.output_tokens;
  const reasoning = u.output_tokens_details?.reasoning_tokens;
  if (typeof reasoning === 'number') usage.thinkingTokens = reasoning;
  return usage;
}

/**
 * The openai chat driver. Rules of the Chat Completions body:
 * - `max_completion_tokens` (the openai-compatible driver sends `max_tokens`).
 * - A bound schema is `response_format: json_schema` with `strict: true`. The prompt mode is
 *   `response_format: json_object` plus the schema instruction in the system prompt.
 * - `effort` is `reasoning_effort`. `thinking: 'off'` without an effort is `reasoning_effort: none`.
 * - `temperature` goes out unless the profile has `noTemperature`.
 * - Cache breakpoints are ignored: openai caches a prompt prefix without them.
 * - `providerOptions.<driver name>` is merged last, then `profileOptions` of the profile name. The
 *   key `api: 'responses'` selects the Responses API. An `OMIT` value removes its key.
 */
export class OpenAiChatDriver extends BaseDriver implements ChatDriver {
  constructor(
    protected readonly profile: DriverProfile,
    name = 'openai',
  ) {
    super(name, CHAT_SPEC_VERSION, ['tools', 'vision', 'schema', 'stream', 'thinking', 'models']);
  }

  protected baseUrl(): string {
    return this.profile.baseUrl ?? OPENAI_BASE_URL;
  }

  protected headers(apiKey: string | undefined): Record<string, string> {
    return apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  }

  /** The merged provider options of this driver: the profile, the call, then the call options of the profile name. */
  protected options(call: Pick<ChatCall, 'providerOptions' | 'profileOptions'>): Record<string, unknown> {
    return mergedOptions(this.profile, call, this.name);
  }

  protected passthrough(call: Pick<ChatCall, 'providerOptions' | 'profileOptions'>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this.options(call)).filter(([k]) => !STEERING_KEYS.has(k)));
  }

  /** The thinking fields of the body. The openai-compatible driver overrides it per host. */
  protected thinkingFields(call: ChatCall): Record<string, unknown> {
    if (call.effort) return { reasoning_effort: call.effort };
    if (call.thinking === 'off') return { reasoning_effort: 'none' };
    return {};
  }

  protected maxTokensField(): string {
    return 'max_completion_tokens';
  }

  private useResponses(call: ChatCall): boolean {
    return this.options(call)['api'] === 'responses';
  }

  /** The Chat Completions body of a call. */
  buildBody(call: ChatCall): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: call.model,
      messages: toChatCompletionsMessages(systemWithSchema(call), call.messages),
      [this.maxTokensField()]: clampMaxTokens(call.maxTokens, this.profile.maxTokens),
    };
    if (call.temperature !== undefined && !this.profile.noTemperature) body['temperature'] = call.temperature;
    if (call.tools?.length) {
      body['tools'] = call.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
      if (call.toolChoice) body['tool_choice'] = call.toolChoice;
    }
    if (call.schema) {
      body['response_format'] =
        call.schemaMode === 'bind'
          ? { type: 'json_schema', json_schema: { name: call.schema.name ?? 'answer', schema: call.schema.schema, strict: true } }
          : { type: 'json_object' };
    }
    return withoutOmit({ ...body, ...this.thinkingFields(call), ...this.passthrough(call) });
  }

  /** The Responses API body of a call. */
  buildResponsesBody(call: ChatCall): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: call.model,
      input: toResponsesInput(call.messages),
      max_output_tokens: clampMaxTokens(call.maxTokens, this.profile.maxTokens),
    };
    const system = systemWithSchema(call);
    if (system) body['instructions'] = system;
    if (call.temperature !== undefined && !this.profile.noTemperature) body['temperature'] = call.temperature;
    if (call.tools?.length) {
      body['tools'] = call.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }));
      if (call.toolChoice) body['tool_choice'] = call.toolChoice;
    }
    if (call.schema) {
      body['text'] = {
        format: call.schemaMode === 'bind' ? { type: 'json_schema', name: call.schema.name ?? 'answer', schema: call.schema.schema, strict: true } : { type: 'json_object' },
      };
    }
    if (call.effort) body['reasoning'] = { effort: call.effort };
    else if (call.thinking === 'off') body['reasoning'] = { effort: 'none' };
    return withoutOmit({ ...body, ...this.passthrough(call) });
  }

  private http(call: ChatCall, path: string, body?: unknown) {
    return {
      driver: this.name,
      profile: this.profile,
      model: call.model,
      url: joinUrl(this.baseUrl(), path),
      headers: this.headers(call.apiKey),
      ...(body === undefined ? {} : { body }),
      ...(call.signal ? { signal: call.signal } : {}),
    };
  }

  async chat(call: ChatCall): Promise<ChatResult> {
    if (this.useResponses(call)) return this.parseResponses(await sendJson(this.http(call, 'responses', this.buildResponsesBody(call)), responsesAnswer), call.model);
    const data = await sendJson(this.http(call, 'chat/completions', this.buildBody(call)), completionAnswer);
    const choice = data.choices[0];
    const msg = choice?.message;
    const toolCalls: ToolCall[] = (msg?.tool_calls ?? []).flatMap((tc) =>
      tc.function?.name ? [{ id: String(tc.id ?? ''), name: tc.function.name, arguments: parseArgs(tc.function.arguments ?? undefined, this.name) }] : [],
    );
    const meta: Record<string, unknown> = { id: data.id };
    const reasoning = msg?.['reasoning_content'] ?? msg?.['reasoning'];
    if (typeof reasoning === 'string' && reasoning) meta['reasoning'] = reasoning;
    if (msg?.refusal) meta['refusal'] = msg.refusal;
    return {
      text: String(msg?.content ?? '').trim(),
      toolCalls,
      stopReason: msg?.refusal ? 'refusal' : mapFinish(choice?.finish_reason),
      usage: completionsUsage(data.usage),
      model: data.model ?? call.model,
      providerMetadata: { [this.name]: meta },
    };
  }

  private parseResponses(data: any, requested: string): ChatResult {
    let text = '';
    const toolCalls: ToolCall[] = [];
    let refusal = false;
    for (const item of data?.output ?? []) {
      if (item.type === 'message') {
        for (const c of item.content ?? []) {
          if (c.type === 'output_text') text += c.text;
          if (c.type === 'refusal') refusal = true;
        }
      } else if (item.type === 'function_call') {
        toolCalls.push({ id: String(item.call_id ?? item.id ?? ''), name: item.name, arguments: parseArgs(item.arguments, this.name) });
      }
    }
    const incomplete = data?.status === 'incomplete' && data?.incomplete_details?.reason === 'max_output_tokens';
    const stopReason: StopReason = refusal ? 'refusal' : toolCalls.length > 0 ? 'tool_use' : incomplete ? 'max_tokens' : 'end';
    return { text: text.trim(), toolCalls, stopReason, usage: responsesUsage(data?.usage), model: data?.model ?? requested, providerMetadata: { [this.name]: { id: data?.id, api: 'responses' } } };
  }

  async *stream(call: ChatCall): AsyncIterable<ChatEvent> {
    if (this.useResponses(call)) {
      yield* this.streamResponses(call);
      return;
    }
    const res = await send(this.http(call, 'chat/completions', { ...this.buildBody(call), stream: true, stream_options: { include_usage: true } }));
    let text = '';
    let finish: string | null = null;
    let usage: any;
    let model = call.model;
    let id = '';
    const acc = new Map<number, { id: string; name: string; args: string }>();
    if (!res.body) throw new LlmError({ kind: 'malformed', driver: this.name, profile: this.profile.name }, `${this.name} sent a stream without a body.`);
    for await (const e of readSse(res.body)) {
      if (e.data === '[DONE]') break;
      const chunk = parseEventJson(e, this.name, completionChunk);
      if (chunk.error) throw new LlmError({ kind: 'server', driver: this.name, profile: this.profile.name }, `${this.name} stream error: ${JSON.stringify(chunk.error).slice(0, 300)}`);
      model = chunk.model ?? model;
      id = chunk.id ?? id;
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      const delta = choice?.delta;
      if (typeof delta?.content === 'string' && delta.content) {
        text += delta.content;
        yield { type: 'text', delta: delta.content };
      }
      const thought = delta?.['reasoning_content'] ?? delta?.['reasoning'];
      if (typeof thought === 'string' && thought) yield { type: 'thinking', delta: thought };
      for (const tc of delta?.tool_calls ?? []) {
        const cur = acc.get(tc.index ?? 0) ?? { id: '', name: '', args: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name = tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        acc.set(tc.index ?? 0, cur);
      }
      if (choice?.finish_reason) finish = choice.finish_reason;
    }
    const toolCalls: ToolCall[] = [...acc.entries()]
      .sort((a, b) => a[0] - b[0])
      .filter(([, t]) => t.name)
      .map(([, t]) => ({ id: t.id, name: t.name, arguments: parseArgs(t.args, this.name) }));
    for (const tc of toolCalls) yield { type: 'tool-call', call: tc };
    yield { type: 'finish', result: { text: text.trim(), toolCalls, stopReason: mapFinish(finish), usage: completionsUsage(usage), model, providerMetadata: { [this.name]: { id } } } };
  }

  private async *streamResponses(call: ChatCall): AsyncIterable<ChatEvent> {
    const res = await send(this.http(call, 'responses', { ...this.buildResponsesBody(call), stream: true }));
    if (!res.body) throw new LlmError({ kind: 'malformed', driver: this.name, profile: this.profile.name }, `${this.name} sent a stream without a body.`);
    for await (const e of readSse(res.body)) {
      if (e.data === '[DONE]') break;
      const ev = parseEventJson(e, this.name, responsesEvent);
      if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') yield { type: 'text', delta: ev.delta };
      else if (ev.type === 'response.reasoning_summary_text.delta' && typeof ev.delta === 'string') yield { type: 'thinking', delta: ev.delta };
      else if (ev.type === 'error' || ev.type === 'response.failed') {
        throw new LlmError({ kind: 'server', driver: this.name, profile: this.profile.name }, `${this.name} stream error: ${JSON.stringify(ev).slice(0, 300)}`);
      } else if (ev.type === 'response.completed') {
        const result = this.parseResponses(checkAnswer(responsesAnswer, ev.response, { driver: this.name, profile: this.profile.name }), call.model);
        for (const tc of result.toolCalls) yield { type: 'tool-call', call: tc };
        yield { type: 'finish', result };
        return;
      }
    }
    throw new LlmError({ kind: 'malformed', driver: this.name, profile: this.profile.name }, `${this.name} ended the stream without response.completed.`);
  }

  async listModels(opts: { apiKey?: string; signal?: AbortSignal }): Promise<string[]> {
    const data = await sendJson({
      driver: this.name,
      profile: this.profile,
      url: joinUrl(this.baseUrl(), 'models'),
      headers: this.headers(opts.apiKey),
      ...(opts.signal ? { signal: opts.signal } : {}),
    }, modelList);
    return data.data.map((m) => m.id);
  }
}

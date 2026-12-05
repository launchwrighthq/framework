// The gemini chat driver: the Gemini API generateContent and streamGenerateContent.
import { BaseDriver } from '@launchwrighthq/kernel';
import { LlmError } from '../../services/errors.mts';
import { geminiAnswer, geminiModels } from '../../services/answers.mts';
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
  type Effort,
  type StopReason,
  splitToolImages,
  systemWithSchema,
  type ToolCall,
  type ToolMessage,
  toolText,
} from './contract.mts';

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/** The headers of a Gemini call. The key goes in a header, never in the URL. */
export function geminiHeaders(apiKey: string | undefined): Record<string, string> {
  return apiKey ? { 'x-goog-api-key': apiKey } : {};
}

function toolResponse(m: ToolMessage): Record<string, unknown> {
  const result = toolText(m.result);
  if (m.isError) return { error: result };
  const trimmed = result.trim();
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return { result }; // The tool gave text that looks like JSON but is not: send it as text.
    }
  }
  return { result };
}

/**
 * Neutral messages to Gemini contents. Consecutive tool results share one user turn, and the
 * images of the run go into one user turn after it.
 */
export function toGeminiContents(messages: ChatMessage[]): any[] {
  const out: any[] = [];
  for (const m of splitToolImages(messages)) {
    if (m.role === 'user') {
      const parts =
        typeof m.content === 'string'
          ? [{ text: m.content }]
          : m.content.map((p) => (p.type === 'image' ? { inlineData: { mimeType: p.mediaType, data: p.data } } : { text: p.text }));
      out.push({ role: 'user', parts });
    } else if (m.role === 'assistant') {
      const parts: any[] = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls ?? []) parts.push({ functionCall: { id: tc.id, name: tc.name, args: tc.arguments } });
      out.push({ role: 'model', parts });
    } else {
      const part = { functionResponse: { id: m.toolCallId, name: m.name, response: toolResponse(m) } };
      const last = out.at(-1);
      if (last && last.role === 'user' && last.parts.every((p: any) => p.functionResponse)) last.parts.push(part);
      else out.push({ role: 'user', parts: [part] });
    }
  }
  return out;
}

const LEVELS: Record<Effort, string> = { low: 'low', medium: 'medium', high: 'high', xhigh: 'high', max: 'high' };

/**
 * The generateContent body of a call. Rules:
 * - A bound schema is `responseMimeType: application/json` with `responseJsonSchema`; the prompt
 *   mode sets only the MIME type and puts the schema in the system instruction.
 * - `thinking: 'off'` is `thinkingBudget: 0`; `on` is `thinkingBudget: -1` (dynamic); `effort` is `thinkingLevel`.
 * - Tool parameters go in `parametersJsonSchema`, so a full JSON schema passes.
 * - `providerOptions.gemini` is merged last, then `profileOptions` of the profile name. An `OMIT`
 *   value removes its key.
 */
export function buildGeminiBody(call: ChatCall, profile: DriverProfile): Record<string, unknown> {
  const body: Record<string, any> = { contents: toGeminiContents(call.messages) };
  const system = systemWithSchema(call);
  if (system) body['systemInstruction'] = { parts: [{ text: system }] };
  const gen: Record<string, unknown> = { maxOutputTokens: clampMaxTokens(call.maxTokens, profile.maxTokens) };
  if (call.temperature !== undefined && !profile.noTemperature) gen['temperature'] = call.temperature;
  if (call.schema) {
    gen['responseMimeType'] = 'application/json';
    if (call.schemaMode === 'bind') gen['responseJsonSchema'] = call.schema.schema;
  }
  if (call.effort) gen['thinkingConfig'] = { thinkingLevel: LEVELS[call.effort] };
  else if (call.thinking === 'off' && !profile.alwaysThinks) gen['thinkingConfig'] = { thinkingBudget: 0 };
  else if (call.thinking === 'on') gen['thinkingConfig'] = { thinkingBudget: -1 };
  body['generationConfig'] = gen;
  if (call.tools?.length) {
    body['tools'] = [{ functionDeclarations: call.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }];
    const mode = call.toolChoice === 'required' ? 'ANY' : call.toolChoice === 'none' ? 'NONE' : 'AUTO';
    body['toolConfig'] = { functionCallingConfig: { mode } };
  }
  return withoutOmit({ ...body, ...mergedOptions(profile, call, 'gemini') });
}

function mapFinish(reason: string | undefined, hasTools: boolean): StopReason {
  if (hasTools) return 'tool_use';
  if (reason === 'STOP') return 'end';
  if (reason === 'MAX_TOKENS') return 'max_tokens';
  if (reason === 'SAFETY' || reason === 'PROHIBITED_CONTENT' || reason === 'BLOCKLIST' || reason === 'RECITATION') return 'refusal';
  return 'other';
}

/** Gemini usage to Usage. `promptTokenCount` includes the cached tokens; `outputTokens` adds the thoughts. */
export function geminiUsage(u: any): ChatResult['usage'] {
  const usage: ChatResult['usage'] = {};
  if (!u) return usage;
  const cached = typeof u.cachedContentTokenCount === 'number' ? u.cachedContentTokenCount : undefined;
  if (typeof u.promptTokenCount === 'number') usage.inputTokens = u.promptTokenCount - (cached ?? 0);
  if (cached !== undefined) usage.cacheReadTokens = cached;
  const thoughts = typeof u.thoughtsTokenCount === 'number' ? u.thoughtsTokenCount : undefined;
  if (typeof u.candidatesTokenCount === 'number' || thoughts !== undefined) usage.outputTokens = (u.candidatesTokenCount ?? 0) + (thoughts ?? 0);
  if (thoughts !== undefined) usage.thinkingTokens = thoughts;
  return usage;
}

/** The gemini chat driver. A function call without an id gets `call_<n>`. */
export class GeminiChatDriver extends BaseDriver implements ChatDriver {
  constructor(private readonly profile: DriverProfile) {
    super('gemini', CHAT_SPEC_VERSION, ['tools', 'vision', 'schema', 'stream', 'thinking', 'models']);
  }

  private url(path: string): string {
    return joinUrl(this.profile.baseUrl ?? GEMINI_BASE_URL, path);
  }

  private http(call: ChatCall, path: string, body: unknown) {
    return {
      driver: 'gemini',
      profile: this.profile,
      model: call.model,
      url: this.url(path),
      headers: geminiHeaders(call.apiKey),
      body,
      ...(call.signal ? { signal: call.signal } : {}),
    };
  }

  async chat(call: ChatCall): Promise<ChatResult> {
    const data = await sendJson(this.http(call, `models/${call.model}:generateContent`, buildGeminiBody(call, this.profile)), geminiAnswer);
    return this.parse([data], call.model);
  }

  /** Joins one or more generateContent answers (a stream gives one per chunk). */
  private parse(chunks: any[], requested: string): ChatResult {
    let text = '';
    const toolCalls: ToolCall[] = [];
    let finish: string | undefined;
    let usage: any;
    let model = requested;
    let blocked: unknown;
    for (const data of chunks) {
      if (data?.promptFeedback?.blockReason) blocked = data.promptFeedback.blockReason;
      if (data?.usageMetadata) usage = data.usageMetadata;
      if (data?.modelVersion) model = data.modelVersion;
      const cand = data?.candidates?.[0];
      if (cand?.finishReason) finish = cand.finishReason;
      for (const part of cand?.content?.parts ?? []) {
        if (part.thought) continue;
        if (typeof part.text === 'string') text += part.text;
        if (part.functionCall) toolCalls.push({ id: String(part.functionCall.id ?? `call_${toolCalls.length + 1}`), name: part.functionCall.name, arguments: part.functionCall.args ?? {} });
      }
    }
    const stopReason = blocked ? 'refusal' : mapFinish(finish, toolCalls.length > 0);
    return { text: text.trim(), toolCalls, stopReason, usage: geminiUsage(usage), model, providerMetadata: { gemini: { finishReason: finish ?? null, ...(blocked ? { blockReason: blocked } : {}) } } };
  }

  async *stream(call: ChatCall): AsyncIterable<ChatEvent> {
    const res = await send(this.http(call, `models/${call.model}:streamGenerateContent?alt=sse`, buildGeminiBody(call, this.profile)));
    if (!res.body) throw new LlmError({ kind: 'malformed', driver: 'gemini', profile: this.profile.name }, 'gemini sent a stream without a body.');
    const chunks: any[] = [];
    for await (const e of readSse(res.body)) {
      const chunk = parseEventJson(e, 'gemini', geminiAnswer);
      if (chunk.error) throw new LlmError({ kind: 'server', driver: 'gemini', profile: this.profile.name }, `gemini stream error: ${JSON.stringify(chunk.error).slice(0, 300)}`);
      chunks.push(chunk);
      for (const part of chunk?.candidates?.[0]?.content?.parts ?? []) {
        if (typeof part.text !== 'string' || !part.text) continue;
        yield part.thought ? { type: 'thinking', delta: part.text } : { type: 'text', delta: part.text };
      }
    }
    const result = this.parse(chunks, call.model);
    for (const tc of result.toolCalls) yield { type: 'tool-call', call: tc };
    yield { type: 'finish', result };
  }

  async listModels(opts: { apiKey?: string; signal?: AbortSignal }): Promise<string[]> {
    const data = await sendJson({
      driver: 'gemini',
      profile: this.profile,
      url: this.url('models?pageSize=1000'),
      headers: geminiHeaders(opts.apiKey),
      ...(opts.signal ? { signal: opts.signal } : {}),
    }, geminiModels);
    return (data.models ?? []).map((m) => m.name.replace(/^models\//, '')).filter(Boolean);
  }
}

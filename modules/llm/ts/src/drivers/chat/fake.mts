import { BaseDriver } from '@launchwrighthq/kernel';
import { kindOfStatus, LlmError } from '../../services/errors.mts';
import { CHAT_SPEC_VERSION, type ChatCall, type ChatDriver, type ChatEvent, type ChatResult, refuseToolImages, type ToolCall } from './contract.mts';

/** One scripted reply of the fake: a partial result, an error to throw, or a function of the call. */
export type FakeChatReply = Partial<ChatResult> | Error | ((call: ChatCall) => Partial<ChatResult> | Promise<Partial<ChatResult>>);

/**
 * The marker test hook of every fake driver: `[case:status-NNN]` in a request text throws the
 * LlmError of HTTP status NNN (a 429 asks for a 2 s wait). Returns undefined without a marker.
 */
export function markerFailure(text: string, driver = 'fake'): LlmError | undefined {
  const m = /\[case:status-(\d{3})\]/.exec(text);
  if (!m) return undefined;
  const status = Number(m[1]);
  return new LlmError(
    { kind: kindOfStatus(status), status, driver, ...(status === 429 ? { retryAfterMs: 2000 } : {}) },
    `${driver} answered HTTP ${status} (fake)`,
  );
}

/** A sample value of a JSON schema: the first enum value, an empty string, 0, false, [] or an object of samples. */
export function sampleOf(schema: unknown): unknown {
  const s = (schema ?? {}) as { type?: string | string[]; enum?: unknown[]; properties?: Record<string, unknown> };
  if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (type === 'object' || s.properties) {
    return Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, sampleOf(v)]));
  }
  if (type === 'string') return 'sample';
  if (type === 'number' || type === 'integer') return 0;
  if (type === 'boolean') return false;
  if (type === 'array') return [];
  return null;
}

/** All the text of the user messages of a call, for the markers. */
export function userText(call: ChatCall): string {
  const parts: string[] = [];
  for (const m of call.messages) {
    if (m.role !== 'user') continue;
    if (typeof m.content === 'string') parts.push(m.content);
    else for (const p of m.content) if (p.type === 'text') parts.push(p.text);
  }
  return parts.join('\n');
}

const tokens = (text: string): number => Math.max(1, Math.ceil(text.length / 4));

/**
 * A chat driver for tests. Without scripted replies it answers in a fixed way: a tool call to the
 * first tool when tools are given and the last message is from the user, a sample JSON value for a
 * schema, and `Fake answer to: <text>` otherwise. It honours the contract markers: see `markerFailure`
 * and `[case:blank]`. `push()` queues replies; each call takes the next one. `calls` records each call.
 * Without `vision` in `capabilities`, a tool result with an image fails as `unsupported`.
 */
export class FakeChatDriver extends BaseDriver implements ChatDriver {
  readonly calls: ChatCall[] = [];
  private readonly replies: FakeChatReply[] = [];

  constructor(opts: { name?: string; replies?: FakeChatReply[]; capabilities?: string[]; models?: string[] } = {}) {
    super(opts.name ?? 'fake', CHAT_SPEC_VERSION, opts.capabilities ?? ['tools', 'vision', 'schema', 'stream', 'thinking', 'cache', 'models']);
    this.replies.push(...(opts.replies ?? []));
    this.models = opts.models ?? ['fake-small', 'fake-large'];
  }

  private readonly models: string[];

  /** Queues replies. */
  push(...replies: FakeChatReply[]): this {
    this.replies.push(...replies);
    return this;
  }

  async chat(call: ChatCall): Promise<ChatResult> {
    refuseToolImages(call.messages, (cap) => this.supports(cap), { driver: this.name });
    this.calls.push(call);
    const reply = this.replies.shift();
    if (reply instanceof Error) throw reply;
    if (reply !== undefined) {
      const partial = typeof reply === 'function' ? await reply(call) : reply;
      return { text: '', toolCalls: [], stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: call.model, ...partial };
    }
    return this.answer(call);
  }

  async *stream(call: ChatCall): AsyncIterable<ChatEvent> {
    const result = await this.chat(call);
    const words = result.text.match(/\S+\s*/g) ?? [];
    for (const w of words) yield { type: 'text', delta: w };
    for (const c of result.toolCalls) yield { type: 'tool-call', call: c };
    yield { type: 'finish', result };
  }

  async listModels(): Promise<string[]> {
    return [...this.models];
  }

  private answer(call: ChatCall): ChatResult {
    const text = userText(call);
    const failure = markerFailure(text, this.name);
    if (failure) throw failure;
    const inputTokens = tokens(`${call.system ?? ''}${text}`);
    const base = { model: call.model, providerMetadata: { fake: { calls: this.calls.length } } };
    if (text.includes('[case:blank]')) return { ...base, text: '', toolCalls: [], stopReason: 'end', usage: { inputTokens, outputTokens: 1 } };
    const last = call.messages.at(-1);
    const tool = call.tools?.[0];
    if (tool && call.toolChoice !== 'none' && last?.role === 'user') {
      const toolCall: ToolCall = { id: `fake_call_${this.calls.length}`, name: tool.name, arguments: (sampleOf(tool.parameters) ?? {}) as Record<string, unknown> };
      return { ...base, text: '', toolCalls: [toolCall], stopReason: 'tool_use', usage: { inputTokens, outputTokens: 8 } };
    }
    const answer = call.schema ? JSON.stringify(sampleOf(call.schema.schema)) : `Fake answer to: ${text.replace(/\s+/g, ' ').trim().slice(0, 80)}`;
    return { ...base, text: answer, toolCalls: [], stopReason: 'end', usage: { inputTokens, outputTokens: tokens(answer) } };
  }
}

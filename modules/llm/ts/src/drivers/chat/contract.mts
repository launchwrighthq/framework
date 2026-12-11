import type { Driver } from '@launchwrighthq/kernel';
import { MAX_TOKENS_DEFAULT } from '../../config.mts';
import { LlmError } from '../../services/errors.mts';
import type { CallBase, ProfileOptions, ProviderMetadata, Usage } from '../../services/types.mts';

/**
 * The version of the ChatDriver interface. A breaking change bumps it. Version 2: a tool result
 * can be a list of parts with an error flag, and messages and results carry thinking blocks.
 */
export const CHAT_SPEC_VERSION = '2';

/**
 * Capabilities of a chat driver:
 * - `tools`: tool definitions and tool calls.
 * - `vision`: image parts in a user message or a tool result.
 * - `schema`: a JSON schema for the answer (bound by the endpoint, or asked for in the prompt).
 * - `stream`: `stream()` yields deltas.
 * - `thinking`: `thinking` and `effort` change the request.
 * - `cache`: cache breakpoints reach the provider. Without it, the driver ignores them.
 * - `models`: `listModels()` lists the models of the endpoint.
 */
export type ChatCapability = 'tools' | 'vision' | 'schema' | 'stream' | 'thinking' | 'cache' | 'models';

/** The lifetime of a prompt cache breakpoint. Everything up to the marked part is cached. */
export type CacheTtl = '5m' | '1h';

/** A part of a user message. `data` is base64 without a `data:` prefix. */
export type ContentPart =
  | { type: 'text'; text: string; cache?: CacheTtl }
  | { type: 'image'; mediaType: string; data: string; cache?: CacheTtl };

export interface ToolDef {
  name: string;
  description: string;
  /** The JSON schema of the arguments. */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  /** The provider id of the call. A tool message gives it back. */
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/**
 * A thinking block of an answer. `driver` names the driver that wrote it, and only that driver
 * sends it back. `redacted` holds the encrypted data of a redacted block.
 */
export interface ThinkingBlock {
  driver: string;
  text?: string;
  signature?: string;
  redacted?: string;
}

/** A tool result: `result` is text or a list of parts; `isError` marks a refused or failed call. */
export type ToolMessage = { role: 'tool'; toolCallId: string; name: string; result: string | ContentPart[]; isError?: boolean };

/**
 * The content blocks of an answer as the provider sent them, in order and untrimmed. Only the
 * driver that `driver` names sends them back, unchanged; every other driver ignores them.
 */
export interface NativeContent {
  driver: string;
  content: unknown[];
}

/** An earlier answer. With `native` of its own driver, that driver sends `native` and reads no other field. */
export type AssistantMessage = { role: 'assistant'; content: string; toolCalls?: ToolCall[]; thinking?: ThinkingBlock[]; native?: NativeContent };

export type ChatMessage = { role: 'user'; content: string | ContentPart[] } | AssistantMessage | ToolMessage;

/** Thinking depth. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type StopReason = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

/** A JSON schema for the answer. `name` is the schema name that some providers want. */
export interface AnswerSchema {
  name?: string;
  schema: Record<string, unknown>;
}

/** One chat call to one driver. The service fills `model`, `apiKey` and the profile limits. */
export interface ChatCall extends CallBase {
  system?: string;
  /** A cache breakpoint on the system prompt. */
  systemCache?: CacheTtl;
  messages: ChatMessage[];
  tools?: ToolDef[];
  /** `auto` (default), `required` (at least one tool call), or `none`. */
  toolChoice?: 'auto' | 'required' | 'none';
  maxTokens?: number;
  temperature?: number;
  /** The answer must be JSON that matches the schema. The answer text is that JSON. */
  schema?: AnswerSchema;
  /**
   * `bind`: the endpoint enforces the schema. `prompt`: the driver asks for JSON in the system
   * prompt and sets JSON mode where the provider has one. The service sets it from the profile.
   */
  schemaMode?: 'bind' | 'prompt';
  /** `on` turns thinking on, `off` turns it off, `auto` (default) leaves the model default. */
  thinking?: 'auto' | 'on' | 'off';
  effort?: Effort;
  /** Provider options keyed by profile name. The driver merges those of its profile last. */
  profileOptions?: ProfileOptions;
}

export interface ChatResult {
  /** The answer text, trimmed. Thinking text is not in it. */
  text: string;
  toolCalls: ToolCall[];
  stopReason: StopReason;
  usage: Usage;
  /** The model that answered, as the provider names it. */
  model: string;
  providerMetadata?: ProviderMetadata;
  /** The thinking blocks of the answer, in order. Absent when the answer has none. */
  thinking?: ThinkingBlock[];
  /** The content blocks of the answer, for a driver that checks that an earlier turn comes back unchanged. */
  native?: NativeContent;
}

/** One event of a stream. The last event is always `finish`. */
export type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'tool-call'; call: ToolCall }
  | { type: 'finish'; result: ChatResult };

/**
 * A chat driver. One instance serves one profile. It throws `LlmError` with a kind
 * (see `services/errors.mts`) and never retries: the service owns retry and failover.
 */
export interface ChatDriver extends Driver {
  chat(call: ChatCall): Promise<ChatResult>;
  /** Needs `stream`. The text deltas joined equal `finish.result.text` before the trim. */
  stream(call: ChatCall): AsyncIterable<ChatEvent>;
  /** Needs `models`. The model ids of the endpoint. */
  listModels?(opts: { apiKey?: string; signal?: AbortSignal }): Promise<string[]>;
}

/** The text of a schema instruction for a provider that does not bind the schema. Same text in TS and Python. */
export function schemaInstruction(schema: AnswerSchema): string {
  return `Answer with one JSON value only, no prose and no code fence. It must match this JSON schema:\n${JSON.stringify(schema.schema)}`;
}

/** The system prompt with the schema instruction added, for `schemaMode: 'prompt'`. */
export function systemWithSchema(call: ChatCall): string | undefined {
  if (!call.schema || call.schemaMode === 'bind') return call.system;
  const instruction = schemaInstruction(call.schema);
  return call.system ? `${call.system}\n\n${instruction}` : instruction;
}

/** The effective max tokens: the request value capped by the profile, or the profile value, or `fallback`. */
export function clampMaxTokens(requested: number | undefined, cap: number | undefined, fallback = MAX_TOKENS_DEFAULT): number {
  if (requested === undefined) return cap ?? fallback;
  return cap === undefined ? requested : Math.min(requested, cap);
}

/** The assistant turn of an answer for the next request: the text, the tool calls, the thinking and the native blocks. */
export function assistantMessage(result: Pick<ChatResult, 'text' | 'toolCalls' | 'thinking' | 'native'>): AssistantMessage {
  return {
    role: 'assistant',
    content: result.text,
    ...(result.toolCalls.length ? { toolCalls: result.toolCalls } : {}),
    ...(result.thinking?.length ? { thinking: result.thinking } : {}),
    ...(result.native ? { native: result.native } : {}),
  };
}

type ImageContent = Extract<ContentPart, { type: 'image' }>;

/** The text of a tool result: the text parts joined by a blank line. */
export function toolText(result: ToolMessage['result']): string {
  if (typeof result === 'string') return result;
  return result.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n');
}

/** The image parts of a tool result, in order. */
export function toolImages(result: ToolMessage['result']): ImageContent[] {
  return typeof result === 'string' ? [] : result.filter((p): p is ImageContent => p.type === 'image');
}

/**
 * The messages with one user message of images after each run of tool results, for a provider
 * that takes no image in a tool result. A run with no image gets no user message.
 */
export function splitToolImages(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  let pending: ContentPart[] = [];
  for (const m of messages) {
    if (pending.length && m.role !== 'tool') {
      out.push({ role: 'user', content: pending });
      pending = [];
    }
    out.push(m);
    if (m.role === 'tool') pending.push(...toolImages(m.result));
  }
  if (pending.length) out.push({ role: 'user', content: pending });
  return out;
}

/** Throws `unsupported` for a tool result with an image when the driver has no `vision`. */
export function refuseToolImages(messages: ChatMessage[], supports: (cap: string) => boolean, facts: { driver: string; profile?: string; model?: string }): void {
  if (supports('vision')) return;
  if (!messages.some((m) => m.role === 'tool' && toolImages(m.result).length > 0)) return;
  throw new LlmError({ kind: 'unsupported', ...facts }, `Driver "${facts.driver}" has no vision support, and a tool result holds an image.`);
}

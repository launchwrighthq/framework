// The shapes of the provider answers that the chat drivers read. Each driver checks an answer
// against its shape before it reads a field, so a malformed answer fails as `llm.malformed` with
// the path of the first bad field. Unknown fields pass: a provider adds fields without notice.
import { z } from '@launchwrighthq/kernel';
import { LlmError } from './errors.mts';

const text = z.string().nullish();

const completionToolCall = z.looseObject({
  id: z.string().nullish(),
  index: z.number().int().nullish(),
  function: z.looseObject({ name: z.string().nullish(), arguments: z.string().nullish() }).nullish(),
});

/** A Chat Completions answer. */
export const completionAnswer = z.looseObject({
  id: z.string().nullish(),
  model: z.string().nullish(),
  choices: z
    .array(
      z.looseObject({
        message: z.looseObject({ content: text, refusal: text, tool_calls: z.array(completionToolCall).nullish() }),
        finish_reason: text,
      }),
    )
    .min(1),
  usage: z.looseObject({}).nullish(),
});

/** One Chat Completions stream chunk. */
export const completionChunk = z.looseObject({
  id: z.string().nullish(),
  model: z.string().nullish(),
  error: z.unknown().optional(),
  choices: z
    .array(z.looseObject({ delta: z.looseObject({ content: text, tool_calls: z.array(completionToolCall).nullish() }).nullish(), finish_reason: text }))
    .nullish(),
  usage: z.looseObject({}).nullish(),
});

const responsesItem = z.looseObject({
  type: z.string(),
  content: z.array(z.looseObject({ type: z.string(), text: z.string().nullish() })).nullish(),
  name: z.string().nullish(),
  arguments: z.string().nullish(),
});

/** A Responses API answer. */
export const responsesAnswer = z.looseObject({
  id: z.string().nullish(),
  model: z.string().nullish(),
  status: z.string().nullish(),
  output: z.array(responsesItem),
  usage: z.looseObject({}).nullish(),
});

/** One Responses API stream event. */
export const responsesEvent = z.looseObject({ type: z.string(), delta: z.unknown().optional(), response: z.unknown().optional() });

/** A list of models with an `id` each: OpenAI and the hosts that copy it. */
export const modelList = z.looseObject({ data: z.array(z.looseObject({ id: z.string() })) });

const geminiPart = z.looseObject({
  text: z.string().nullish(),
  thought: z.boolean().nullish(),
  functionCall: z.looseObject({ id: z.string().nullish(), name: z.string(), args: z.record(z.string(), z.unknown()).nullish() }).nullish(),
});

/** A Gemini generateContent answer, or one chunk of its stream. */
export const geminiAnswer = z.looseObject({
  candidates: z
    .array(z.looseObject({ content: z.looseObject({ parts: z.array(geminiPart).nullish() }).nullish(), finishReason: z.string().nullish() }))
    .nullish(),
  promptFeedback: z.looseObject({ blockReason: z.string().nullish() }).nullish(),
  usageMetadata: z.looseObject({}).nullish(),
  modelVersion: z.string().nullish(),
  error: z.unknown().optional(),
});

/** The Gemini model list. */
export const geminiModels = z.looseObject({ models: z.array(z.looseObject({ name: z.string() })).nullish() });

/** An Anthropic Messages answer. */
export const anthropicAnswer = z.looseObject({
  id: z.string().nullish(),
  model: z.string().nullish(),
  stop_reason: z.string().nullish(),
  content: z.array(z.looseObject({ type: z.string() })),
  usage: z.looseObject({}).nullish(),
});

/** `value` when it fits `schema`. Otherwise throws `llm.malformed` with the path of the first bad field. */
export function checkAnswer<T>(schema: z.ZodType<T>, value: unknown, facts: { driver: string; profile?: string; model?: string }): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const at = issue === undefined || issue.path.length === 0 ? 'the answer' : issue.path.map(String).join('.');
  throw new LlmError({ kind: 'malformed', ...facts }, `${facts.driver} gave an answer of the wrong shape at ${at}: ${issue?.message ?? 'invalid'}.`, {
    cause: parsed.error,
  });
}

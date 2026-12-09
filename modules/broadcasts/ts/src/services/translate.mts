// The translation draft of a campaign message. One `llm` chat call takes the
// message of one locale and gives a draft per target locale. The operator reads and edits each draft before a send.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type Message, messageSchema } from './words.mts';

/** The routing task of the call (`llm.tasks['broadcasts.translate']`). */
export const TRANSLATE_TASK = 'broadcasts.translate';

/** Gives a draft of `message` in each locale of `to`. */
export interface Translator {
  translate(message: Message, from: string, to: readonly string[]): Promise<Record<string, Message>>;
}

const SYSTEM = [
  'You translate one short broadcast message of an app.',
  'Keep the meaning, the tone, the line breaks, every URL, every HTML tag and every {placeholder} as they are.',
  'Translate the fields title, text, html and action.label when the source has them. Never translate action.url.',
  'Answer with JSON only: {"translations": [{"locale": "<tag>", "message": {...}}]} with one entry per target locale.',
].join(' ');

const answerSchema = z.object({ translations: z.array(z.object({ locale: z.string(), message: messageSchema })) });

/** The part of the `llm` service that the translator calls. `LlmManager` of `llm` fits. */
export interface TranslatorLlm {
  chat(
    task: string,
    ask: { system: string; messages: Array<{ role: 'user'; content: string }>; schema: { name: string; schema: Record<string, unknown> } },
  ): Promise<{ json?: unknown }>;
}

/** A translator over the `llm` service: one `broadcasts.translate` call for every target locale. */
export function llmTranslator(llm: TranslatorLlm): Translator {
  return {
    async translate(message, from, to) {
      if (to.length === 0) return {};
      const result = await llm.chat(TRANSLATE_TASK, {
        system: SYSTEM,
        messages: [{ role: 'user', content: JSON.stringify({ source: from, targets: to, message }) }],
        schema: { name: 'translations', schema: z.toJSONSchema(answerSchema) as Record<string, unknown> },
      });
      const parsed = answerSchema.safeParse(result.json);
      if (!parsed.success) {
        throw new LaunchwrightError('broadcasts.translate.answer', `The ${TRANSLATE_TASK} answer has no valid translations list.`, { cause: parsed.error });
      }
      const out: Record<string, Message> = {};
      for (const t of parsed.data.translations) {
        if (!to.includes(t.locale)) continue;
        out[t.locale] = { ...t.message, ...(message.action !== undefined && t.message.action !== undefined ? { action: { ...t.message.action, url: message.action.url } } : {}) };
      }
      return out;
    },
  };
}

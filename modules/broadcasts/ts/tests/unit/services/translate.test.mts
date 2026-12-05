// The translation draft over llm: one chat call with the source and the targets, the drafts of the
// targets only, and the action link of the source kept.
import type { LlmManager } from '@launchwrighthq/llm';
import { describe, expect, it } from 'vitest';
import { llmTranslator, TRANSLATE_TASK } from '../../../src/index.mts';

type Chat = Pick<LlmManager, 'chat'>;

/** An llm stand-in whose chat answers `json` and records each call. */
function answering(json: unknown): Chat & { calls: Array<{ task: string; content: unknown }> } {
  const calls: Array<{ task: string; content: unknown }> = [];
  return {
    calls,
    chat: (async (task: string, req: { messages?: Array<{ content: unknown }> }) => {
      calls.push({ task, content: JSON.parse(String(req.messages?.[0]?.content)) });
      return { json };
    }) as unknown as Chat['chat'],
  };
}

const SOURCE = { title: 'News', text: 'Read the news', action: { label: 'Open', url: 'https://app.example/news' } };

describe('llmTranslator', () => {
  it('asks once for every target and keeps the source link in each draft', async () => {
    const llm = answering({
      translations: [
        { locale: 'de', message: { title: 'Neues', text: 'Lies das Neue', action: { label: 'Öffnen', url: 'https://evil.example' } } },
        { locale: 'xx', message: { text: 'not asked' } },
      ],
    });
    const drafts = await llmTranslator(llm).translate(SOURCE, 'en', ['de']);
    expect(drafts).toEqual({ de: { title: 'Neues', text: 'Lies das Neue', action: { label: 'Öffnen', url: SOURCE.action.url } } });
    expect(llm.calls).toEqual([{ task: TRANSLATE_TASK, content: { source: 'en', targets: ['de'], message: SOURCE } }]);
  });

  it('refuses an answer without a translations list', async () => {
    await expect(llmTranslator(answering({ text: 'hi' })).translate(SOURCE, 'en', ['de'])).rejects.toMatchObject({ code: 'broadcasts.translate.answer' });
  });
});

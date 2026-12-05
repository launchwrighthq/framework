// The gemini driver: tool results with parts and an error flag, and the options per profile.
import { describe, expect, it } from 'vitest';
import { buildGeminiBody, type DriverProfile, GeminiChatDriver } from '../../../../src/index.mts';
import { OMIT } from '../../../../src/services/types.mts';
import { answering } from '../../../support/recorded.mts';

const base: DriverProfile = { name: 'p', timeoutMs: 5_000, bindsSchema: true, alwaysThinks: false, noTemperature: false };
const PNG = 'iVBORw0KGgo=';

describe('buildGeminiBody', () => {
  it('sends an error result and the images after the run of tool results', () => {
    const body = buildGeminiBody(
      {
        model: 'm',
        messages: [
          { role: 'user', content: 'Look.' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              { id: 't1', name: 'shot', arguments: {} },
              { id: 't2', name: 'ping', arguments: {} },
            ],
            thinking: [{ driver: 'anthropic', text: 'x', signature: 's' }],
          },
          {
            role: 'tool',
            toolCallId: 't1',
            name: 'shot',
            result: [
              { type: 'text', text: 'Page.' },
              { type: 'image', mediaType: 'image/png', data: PNG },
            ],
          },
          { role: 'tool', toolCallId: 't2', name: 'ping', result: 'no route', isError: true },
        ],
      },
      base,
    );
    expect((body['contents'] as unknown[]).slice(1)).toEqual([
      {
        role: 'model',
        parts: [{ functionCall: { id: 't1', name: 'shot', args: {} } }, { functionCall: { id: 't2', name: 'ping', args: {} } }],
      },
      {
        role: 'user',
        parts: [
          { functionResponse: { id: 't1', name: 'shot', response: { result: 'Page.' } } },
          { functionResponse: { id: 't2', name: 'ping', response: { error: 'no route' } } },
        ],
      },
      { role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }] },
    ]);
  });

  it('merges the options of its profile and removes OMIT', () => {
    const body = buildGeminiBody(
      {
        model: 'm',
        messages: [{ role: 'user', content: 'Hi.' }],
        providerOptions: { gemini: { safetySettings: [] } },
        profileOptions: { p: { generationConfig: OMIT, cachedContent: 'c1' } },
      },
      base,
    );
    expect(body).not.toHaveProperty('generationConfig');
    expect(body).toMatchObject({ safetySettings: [], cachedContent: 'c1' });
  });
});

describe('GeminiChatDriver answers', () => {
  it('fails an answer whose candidates are not a list as malformed', async () => {
    const driver = new GeminiChatDriver(answering({ candidates: 'none' }));
    await expect(driver.chat({ model: 'm', apiKey: 'k', messages: [{ role: 'user', content: 'Hi.' }] })).rejects.toMatchObject({
      code: 'llm.malformed',
      message: expect.stringContaining('candidates'),
    });
  });
});

// The openai and openai-compatible drivers: tool results with parts, thinking blocks and the
// options per profile.
import { describe, expect, it } from 'vitest';
import { type ChatCall, type ChatMessage, type DriverProfile, OpenAiChatDriver, OpenAiCompatibleChatDriver } from '../../../../src/index.mts';
import { OMIT } from '../../../../src/services/types.mts';
import { answering } from '../../../support/recorded.mts';

const base: DriverProfile = { name: 'p', timeoutMs: 5_000, bindsSchema: true, alwaysThinks: false, noTemperature: false };
const PNG = 'iVBORw0KGgo=';
const URL_PNG = `data:image/png;base64,${PNG}`;
const call = (messages: ChatMessage[], extra: Partial<ChatCall> = {}): ChatCall => ({ model: 'm', messages, ...extra });
const SHOT = [
  { type: 'text' as const, text: 'Page.' },
  { type: 'text' as const, text: 'Footer.' },
  { type: 'image' as const, mediaType: 'image/png', data: PNG },
];
const loop = (): ChatCall =>
  call([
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
    { role: 'tool', toolCallId: 't1', name: 'shot', result: SHOT, isError: true },
    { role: 'tool', toolCallId: 't2', name: 'ping', result: [{ type: 'image', mediaType: 'image/jpeg', data: 'AAA=' }] },
    { role: 'user', content: 'Next.' },
  ]);

describe('OpenAiChatDriver answers', () => {
  it('fails an answer whose choices are not a list as malformed', async () => {
    const driver = new OpenAiChatDriver(answering({ id: 'x', choices: 'none' }));
    await expect(driver.chat(call([{ role: 'user', content: 'Hi.' }]))).rejects.toMatchObject({ code: 'llm.malformed', message: expect.stringContaining('choices') });
  });

  it('fails a Responses API answer without output as malformed', async () => {
    const driver = new OpenAiChatDriver({ ...answering({ id: 'x', status: 'completed' }), providerOptions: { openai: { api: 'responses' } } });
    await expect(driver.chat(call([{ role: 'user', content: 'Hi.' }]))).rejects.toMatchObject({ code: 'llm.malformed', message: expect.stringContaining('output') });
  });

  it('fails a model list whose entries have no id as malformed', async () => {
    await expect(new OpenAiChatDriver(answering({ data: [{ name: 'm' }] })).listModels({})).rejects.toMatchObject({ code: 'llm.malformed' });
  });
});

describe('OpenAiChatDriver', () => {
  it('sends tool text in the tool message and images in one user message after the run', () => {
    const body = new OpenAiChatDriver(base).buildBody(loop());
    expect((body['messages'] as unknown[]).slice(2)).toEqual([
      { role: 'tool', tool_call_id: 't1', content: 'Page.\n\nFooter.' },
      { role: 'tool', tool_call_id: 't2', content: '' },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: URL_PNG } },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA=' } },
        ],
      },
      { role: 'user', content: 'Next.' },
    ]);
  });

  it('drops thinking blocks from the assistant message', () => {
    const body = new OpenAiChatDriver(base).buildBody(loop());
    expect((body['messages'] as unknown[])[1]).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: 't1', type: 'function', function: { name: 'shot', arguments: '{}' } },
        { id: 't2', type: 'function', function: { name: 'ping', arguments: '{}' } },
      ],
    });
  });

  it('sends tool images in a user message on the Responses API', () => {
    const body = new OpenAiChatDriver(base).buildResponsesBody(call([{ role: 'user', content: 'Look.' }, { role: 'tool', toolCallId: 't1', name: 'shot', result: SHOT }]));
    expect((body['input'] as unknown[]).slice(1)).toEqual([
      { type: 'function_call_output', call_id: 't1', output: 'Page.\n\nFooter.' },
      { role: 'user', content: [{ type: 'input_image', image_url: URL_PNG }] },
    ]);
  });

  it('removes an OMIT value at any depth', () => {
    const body = new OpenAiChatDriver(base).buildBody(call([{ role: 'user', content: 'Hi.' }], { providerOptions: { openai: { metadata: { keep: '1', drop: OMIT }, list: [1, OMIT] } } }));
    expect(body['metadata']).toEqual({ keep: '1' });
    expect(body['list']).toEqual([1]);
  });
});

describe('OpenAiCompatibleChatDriver', () => {
  it('gives two profiles on one driver their own options', () => {
    const body = (name: string) =>
      new OpenAiCompatibleChatDriver({ ...base, name, baseUrl: 'http://127.0.0.1:1/v1' }).buildBody(
        call([{ role: 'user', content: 'Hi.' }], {
          temperature: 0.5,
          providerOptions: { 'openai-compatible': { top_p: 0.9 } },
          profileOptions: { gateway: { temperature: OMIT, top_k: 3 }, local: { seed: 1 } },
        }),
      );
    const gateway = body('gateway');
    const local = body('local');
    expect(gateway).not.toHaveProperty('temperature');
    expect(gateway).toMatchObject({ top_k: 3, top_p: 0.9 });
    expect(local).toMatchObject({ temperature: 0.5, seed: 1, top_p: 0.9 });
    expect(local).not.toHaveProperty('top_k');
  });
});

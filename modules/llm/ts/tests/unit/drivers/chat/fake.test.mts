// The fake chat driver: tool results with parts reach it as given.
import { describe, expect, it } from 'vitest';
import { type ChatCall, FakeChatDriver } from '../../../../src/index.mts';

const call = (): ChatCall => ({
  model: 'm',
  messages: [
    { role: 'user', content: 'Look.' },
    {
      role: 'tool',
      toolCallId: 't1',
      name: 'shot',
      result: [
        { type: 'text', text: 'Page.' },
        { type: 'image', mediaType: 'image/png', data: 'x' },
      ],
      isError: true,
    },
  ],
});

describe('FakeChatDriver', () => {
  it('keeps a tool result with parts as given', async () => {
    const fake = new FakeChatDriver();
    await fake.chat(call());
    expect(fake.calls[0]?.messages[1]).toEqual(call().messages[1]);
  });

  it('refuses a tool image without the vision capability', async () => {
    await expect(new FakeChatDriver({ capabilities: ['tools'] }).chat(call())).rejects.toMatchObject({ kind: 'unsupported' });
  });
});

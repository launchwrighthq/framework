// A renderer card goes out as an upload once, then as its saved file_id.
import { describe, expect, it } from 'vitest';
import { BotApi } from '../../../../src/engine/services/api.mts';
import { type CardImage, type CardRenderer, sendCard } from '../../../../src/engine/services/cards.mts';
import { Sender } from '../../../../src/engine/services/sender.mts';
import { FakeRateGate } from '../../../../src/drivers/rate-gate/fake.mts';
import { FAKE_API_URL, FakeBotApi } from '../../../../src/testing/index.mts';

describe('sendCard', () => {
  it('uploads the image once and then sends the file_id that Telegram gave', async () => {
    const fake = new FakeBotApi();
    fake.on('sendPhoto', (p) => ({ message_id: 1, date: 1, chat: { id: p.chat_id, type: 'private' }, photo: [{ file_id: 'small', width: 90 }, { file_id: 'large', width: 1280 }] }));
    const api = new BotApi({ token: '111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', apiUrl: FAKE_API_URL, fetch: fake.fetch });
    const sender = new Sender({ gate: () => new FakeRateGate(), limits: { perChatPerSec: 100 } });
    const saved = new Map<string, string>();
    const renderer: CardRenderer = {
      async telegramCard(_template, _props, opts): Promise<CardImage> {
        const fileId = saved.get(`${opts.scope}:h1`);
        return fileId ? { hash: 'h1', fileId } : { hash: 'h1', key: 'k', contentType: 'image/png', bytes: new Uint8Array([1, 2]) };
      },
      async saveFileId(hash, scope, fileId) {
        saved.set(`${scope}:${hash}`, fileId);
      },
    };
    await sendCard(sender, api, renderer, 5, { template: 'card.x', props: {} }, { caption: 'One' });
    await sendCard(sender, api, renderer, 5, { template: 'card.x', props: {} });
    const [first, second] = fake.callsOf('sendPhoto');
    expect(first).toMatchObject({ photo: { filename: 'h1.png', type: 'image/png' }, caption: 'One' });
    expect(second).toMatchObject({ photo: 'large' });
    expect(saved.get('bot:111111:h1')).toBe('large');
  });
});

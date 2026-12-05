// The media file_id cache sends an asset once as an upload, then as the saved file_id, and
// re-uploads when Telegram rejects the file_id.
import { describe, expect, it } from 'vitest';
import { FakeRateGate } from '../../../src/drivers/rate-gate/fake.mts';
import { FakeStateStore } from '../../../src/drivers/state/fake.mts';
import { BotApi } from '../../../src/engine/services/api.mts';
import { Sender } from '../../../src/engine/services/sender.mts';
import { assetHash, fileIdKey, sendMedia } from '../../../src/services/media.mts';
import { FAKE_API_URL, FakeBotApi } from '../../../src/testing/index.mts';

const TOKEN = '111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const BOT_ID = 111111;
const ASSET = { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' };

function wiring(fake: FakeBotApi): { api: BotApi; sender: Sender; state: FakeStateStore } {
  const api = new BotApi({ token: TOKEN, apiUrl: FAKE_API_URL, fetch: fake.fetch });
  const sender = new Sender({ gate: () => new FakeRateGate(), limits: { perChatPerSec: 1000, perBotPerSec: 1000 } });
  return { api, sender, state: new FakeStateStore() };
}

describe('sendMedia', () => {
  it('uploads the asset once and then sends the saved file_id', async () => {
    const fake = new FakeBotApi();
    fake.on('sendPhoto', (p) => ({ message_id: 1, date: 1, chat: { id: p.chat_id, type: 'private' }, photo: [{ file_id: 'small', width: 90 }, { file_id: 'FID', width: 1280 }] }));
    const { api, sender, state } = wiring(fake);
    await sendMedia(sender, api, state, 5, 'photo', ASSET, { caption: 'One' });
    await sendMedia(sender, api, state, 5, 'photo', ASSET);
    const [first, second] = fake.callsOf('sendPhoto');
    expect(first).toMatchObject({ photo: { type: 'image/png' }, caption: 'One' });
    expect(second).toMatchObject({ photo: 'FID' });
    expect(await state.get(fileIdKey(BOT_ID, assetHash(ASSET.bytes)))).toBe('FID');
  });

  it('re-uploads the asset when Telegram rejects the saved file_id', async () => {
    const fake = new FakeBotApi();
    fake.on('sendPhoto', (p) => ({ message_id: 1, date: 1, chat: { id: p.chat_id, type: 'private' }, photo: [{ file_id: 'FID', width: 1280 }] }));
    const { api, sender, state } = wiring(fake);
    await sendMedia(sender, api, state, 5, 'photo', ASSET);
    fake.fail('sendPhoto', { error_code: 400, description: 'Bad Request: wrong file identifier/HTTP URL specified' }, { match: (p) => typeof p.photo === 'string' });
    await sendMedia(sender, api, state, 5, 'photo', ASSET);
    const calls = fake.callsOf('sendPhoto');
    expect(calls).toHaveLength(3);
    expect(calls[1]).toMatchObject({ photo: 'FID' });
    expect(calls[2]?.photo).toMatchObject({ type: 'image/png' });
    expect(await state.get(fileIdKey(BOT_ID, assetHash(ASSET.bytes)))).toBe('FID');
  });
});

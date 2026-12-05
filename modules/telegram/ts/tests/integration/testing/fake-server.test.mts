// The fake Telegram server over loopback HTTP with a tiny echo bot: polling and webhook delivery,
// offsets, the Stars payment flow and the files that a bot sends.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BotApi, inputFile } from '../../../src/engine/index.mts';
import { type FakeTelegram, serveFakeTelegram } from '../../../src/testing/index.mts';
import { pollingBot, webhookBot } from '../../support/echo-bot.mts';
import { later, warmFetch } from '../../support/later.mts';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const BOT = { username: 'echo_bot', token: TOKEN };
const PERSONA = { id: 'owner', telegramId: 5001, firstName: 'Grace' };
const MASTER = 'm'.repeat(40);

beforeAll(warmFetch);

interface Message {
  id: number;
  from: string;
  text?: string;
  photo?: string;
  invoice?: { payload: string; paid?: boolean };
}

async function start(webhook?: { url: string; secret: string }): Promise<FakeTelegram> {
  const fake = await serveFakeTelegram({ env: 'development', bots: [BOT], personas: [PERSONA], webhook });
  later(() => fake.close());
  return fake;
}

async function act(fake: FakeTelegram, action: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(`${fake.url}/__tg/api/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bot: 'echo_bot', persona: 'owner', ...body }) });
  const answer = (await res.json()) as Record<string, unknown>;
  expect(answer).toMatchObject({ ok: true });
  return answer;
}

async function messages(fake: FakeTelegram): Promise<Message[]> {
  const state = (await (await fetch(`${fake.url}/__tg/api/state?bot=echo_bot&persona=owner`)).json()) as { chat: { messages: Message[] } };
  return state.chat.messages;
}

async function texts(fake: FakeTelegram): Promise<Array<string | undefined>> {
  return (await messages(fake)).map((m) => m.text);
}

describe('the fake Telegram server', () => {
  it('lets a polling echo bot read persona messages with getUpdates offsets', async () => {
    const fake = await start();
    const bot = pollingBot(new BotApi({ token: TOKEN, apiUrl: fake.url }));
    later(() => bot.stop());

    await act(fake, 'send', { text: 'hello' });
    await vi.waitFor(async () => expect(await texts(fake)).toEqual(['hello', 'echo: hello']));
    await act(fake, 'send', { text: 'again' });
    await vi.waitFor(async () => expect(await texts(fake)).toEqual(['hello', 'echo: hello', 'again', 'echo: again']));

    expect(bot.seen.map((u) => u.message?.text)).toEqual(['hello', 'again']);
    expect(bot.seen[0]?.message?.from).toMatchObject({ id: 5001, first_name: 'Grace' });
    const offsets = fake.api.callsOf('getUpdates').map((p) => p.offset);
    expect(offsets).toContain(0);
    expect(offsets).toContain((bot.seen[0]?.update_id ?? 0) + 1);
  });

  it('posts each update to the webhook with the secret header that the engine derives', async () => {
    const client: { api?: BotApi } = {};
    const bot = await webhookBot(() => client.api as BotApi, { master: MASTER });
    later(() => bot.stop());
    const fake = await start({ url: `${bot.url}/tg/bots/{botId}`, secret: MASTER });
    client.api = new BotApi({ token: TOKEN, apiUrl: fake.url });

    await act(fake, 'send', { text: '/start' });
    await vi.waitFor(async () => expect(await texts(fake)).toEqual(['/start', 'Welcome, Grace']));
    expect(bot.refused).toBe(0);
    expect(bot.seen[0]?.message?.entities).toEqual([{ type: 'bot_command', offset: 0, length: 6 }]);
    expect(fake.api.callsOf('getUpdates')).toEqual([]);
  });

  it('sends updates to the URL and secret token of a bot that called setWebhook', async () => {
    const fake = await start();
    const api = new BotApi({ token: TOKEN, apiUrl: fake.url });
    const bot = await webhookBot(() => api, { secretToken: 's3cret-token' });
    later(() => bot.stop());
    await api.setWebhook({ url: `${bot.url}/hook`, secret_token: 's3cret-token' });
    expect((await api.getWebhookInfo()).url).toBe(`${bot.url}/hook`);

    await act(fake, 'send', { text: 'via hook' });
    await vi.waitFor(async () => expect(await texts(fake)).toEqual(['via hook', 'echo: via hook']));
    expect(bot.refused).toBe(0);
  });

  it('answers a callback button and shows the answerCallbackQuery text', async () => {
    const fake = await start();
    const bot = pollingBot(new BotApi({ token: TOKEN, apiUrl: fake.url }));
    later(() => bot.stop());
    await act(fake, 'send', { text: '/start' });
    await vi.waitFor(async () => expect(await texts(fake)).toContain('Welcome, Grace'));
    const welcome = (await messages(fake)).find((m) => m.text === 'Welcome, Grace') as Message;

    await act(fake, 'callback', { messageId: welcome.id, data: 'ping' });
    await vi.waitFor(async () => expect(await texts(fake)).toContain('pong'));
    const state = (await (await fetch(`${fake.url}/__tg/api/state?bot=echo_bot&persona=owner`)).json()) as { chat: { notice: string } };
    expect(state.chat.notice).toBe('Pong');
    expect(bot.seen.find((u) => u.callback_query)?.callback_query).toMatchObject({ data: 'ping', from: { id: 5001 }, message: { message_id: welcome.id } });
  });

  it('runs a Stars invoice through pre_checkout_query and successful_payment', async () => {
    const fake = await start();
    const bot = pollingBot(new BotApi({ token: TOKEN, apiUrl: fake.url }));
    later(() => bot.stop());
    await act(fake, 'send', { text: '/buy' });
    await vi.waitFor(async () => expect((await messages(fake)).some((m) => m.invoice?.payload === 'gem-1')).toBe(true));
    const invoice = (await messages(fake)).find((m) => m.invoice) as Message;

    await act(fake, 'pay', { messageId: invoice.id });
    await vi.waitFor(async () => expect(await texts(fake)).toContain('Thanks for gem-1'));
    expect(fake.api.callsOf('answerPreCheckoutQuery')).toEqual([expect.objectContaining({ ok: true })]);
    expect(bot.seen.find((u) => u.pre_checkout_query)?.pre_checkout_query).toMatchObject({ currency: 'XTR', total_amount: 5, invoice_payload: 'gem-1' });
    expect(bot.seen.find((u) => u.message?.successful_payment)?.message?.successful_payment).toMatchObject({ total_amount: 5, invoice_payload: 'gem-1' });
    expect((await messages(fake)).find((m) => m.invoice)?.invoice?.paid).toBe(true);
  });

  it('serves a photo that the bot uploaded under the file path of getFile', async () => {
    const fake = await start();
    const api = new BotApi({ token: TOKEN, apiUrl: fake.url });
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    await api.sendPhoto(5001, inputFile(bytes, 'card.png', 'image/png'), { caption: 'A card' });

    const [photo] = await messages(fake);
    expect(photo).toMatchObject({ from: 'bot', text: 'A card' });
    const fileId = String(photo?.photo).split('/').at(-1) as string;
    const file = await api.call<{ file_path: string }>('getFile', { file_id: fileId });
    const viaBotApi = await fetch(`${fake.url}/file/bot${TOKEN}/${file.file_path}`);
    expect(viaBotApi.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await viaBotApi.arrayBuffer())).toEqual(bytes);
    const viaPage = await fetch(`${fake.url}${String(photo?.photo)}`);
    expect(new Uint8Array(await viaPage.arrayBuffer())).toEqual(bytes);
  });
});

// The telegram module in the playground: the bot on a webhook with the `start` feature and
// its menu, Mini App sign-in through `auth` (valid, expired, forged), and the bot-wide send of a
// campaign row that goes again after a 429. Every Bot API call goes to the fake Bot API.
import { TELEGRAM, TELEGRAM_BOTS, TELEGRAM_FETCH, TELEGRAM_MENU, TELEGRAM_SENDER, webhookSecret } from '@launchwrighthq/telegram';
import { verifyInitData } from '@launchwrighthq/telegram/miniapp';
import { FAKE_API_URL, FakeBotApi, makeUpdate, signInitDataForTest } from '@launchwrighthq/telegram/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { bindings, type Booted, bootPlayground, request } from '../support/playground.mts';

const telegram = projectConfig.modules.telegram;
const BOT_TOKEN = telegram.bots.brand.token;
const BOT_ID = Number(BOT_TOKEN.split(':')[0]);
const user = JSON.stringify({ id: 777, first_name: 'Ada', language_code: 'en' });

let booted: Booted;
const fake = new FakeBotApi();
beforeAll(async () => {
  if (telegram.apiUrl !== FAKE_API_URL) throw new Error(`the playground config points the bot at ${telegram.apiUrl}, not at the fake Bot API ${FAKE_API_URL}`);
  booted = await bootPlayground({ extra: [bindings('test-telegram-fetch', ['telegram'], (app) => app.instance(TELEGRAM_FETCH, fake.fetch))] });
});
afterAll(async () => {
  await booted?.app.shutdown();
});
// The preset shuffles the tests, so each test starts on a fake Bot API with no recorded call.
beforeEach(() => {
  fake.reset();
});

describe('bot on a webhook', () => {
  it('runs the start command of the feature and refuses a wrong secret', async () => {
    const post = (secret: string, updateId: number) =>
      request(booted.hono, `/tg/bots/${BOT_ID}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
        body: JSON.stringify(makeUpdate.command('start', '', { updateId })),
      });
    expect((await post('wrong', 1)).status).toBe(401);
    const res = await post(webhookSecret(telegram.webhook.secret, BOT_ID), 2);
    expect(res.status).toBe(200);
    await booted.app.get(TELEGRAM).drain();
    expect(booted.logs.filter((l) => l.includes('telegram.update.failed'))).toEqual([]);
    const sent = fake.callsOf('sendMessage');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.['text']).toBe('Welcome to the playground bot.');
    expect(JSON.stringify(sent[0]?.['reply_markup'])).toContain('nav:go:help');
  });

  it('syncs the command menu of the feature', async () => {
    const bot = await booted.app.get(TELEGRAM_BOTS).get(BOT_ID);
    expect(bot).toBeDefined();
    await booted.app.get(TELEGRAM_MENU).sync(bot!);
    const commands = fake.callsOf('setMyCommands').flatMap((c) => (c['commands'] as Array<{ command: string }>).map((x) => x.command));
    expect(commands).toEqual(expect.arrayContaining(['start', 'help']));
  });
});

describe('Mini App sign-in', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const signIn = (initData: string) =>
    request(booted.hono, '/account/auth/telegram/initdata', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData }) });

  it('sets a session for a signed initData', async () => {
    const data = signInitDataForTest({ auth_date: String(now()), user }, BOT_TOKEN);
    expect(verifyInitData(data, BOT_TOKEN).user?.id).toBe(777);
    const res = await signIn(data);
    expect(res.status, booted.logs.slice(-3).join('\n')).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('__Host-lw_session=');
  });

  it('refuses an expired initData', async () => {
    const res = await signIn(signInitDataForTest({ auth_date: String(now() - 2 * 86_400), user }, BOT_TOKEN));
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie') ?? '').not.toContain('__Host-lw_session=');
  });

  it('refuses a forged initData', async () => {
    const forged = signInitDataForTest({ auth_date: String(now()), user }, '999999:SomeOtherBotTokenAAAAAAAAAAAAAAAAA');
    expect((await signIn(forged)).status).toBe(401);
    const changed = signInitDataForTest({ auth_date: String(now()), user }, BOT_TOKEN).replace('Ada', 'Eve');
    expect((await signIn(changed)).status).toBe(401);
  });
});

describe('TELEGRAM_SENDER', () => {
  it('sends a campaign row to two chats with a bot-wide pause and sends again after a 429', async () => {
    fake.reset();
    fake.fail('sendMessage', { error_code: 429, description: 'Too Many Requests: retry after 1', parameters: { retry_after: 1 } }, { match: (p) => p['chat_id'] === 2002 });
    const api = await booted.app.get(TELEGRAM_BOTS).api(BOT_ID);
    const sender = booted.app.get(TELEGRAM_SENDER);
    const answers = [];
    for (const chatId of [2001, 2002]) answers.push(await sender.deliver(api, 'sendMessage', { chat_id: chatId, text: 'Hello' }, { pause: 'bot' }));
    expect(answers.map((a) => a.status)).toEqual(['ok', 'ok']);
    const calls = fake.callsOf('sendMessage').map((c) => c['chat_id']);
    // 2002 is sent twice: the 429, then the same call again after retry_after.
    expect(calls.filter((c) => c === 2002)).toHaveLength(2);
    expect(calls.filter((c) => c === 2001)).toHaveLength(1);
  });
});

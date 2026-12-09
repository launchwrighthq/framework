// A bot that the registry adds or adopts at run time gets its webhook, its menu and its profile
// at once, in a booted app. The app has no menu entry, so the menu duty clears the menu.
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider } from '@launchwrighthq/db';
import { httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { TELEGRAM_BOTS, TELEGRAM_VAULT, telegramProvider } from '../../../../src/index.mts';
import { createTelegramTables, FAKE_API_URL, FakeBotApi, makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { BOT_B, MASTER } from '../../../support/harness.mts';
import { fakeApiProvider } from '../../../support/fake-api.mts';

const NEW_TOKEN = '333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
const open: App[] = [];

afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

async function boot(webhook: Record<string, unknown> = { secret: MASTER, baseUrl: 'https://api.example.com' }): Promise<{ app: App; fake: FakeBotApi }> {
  const fake = new FakeBotApi();
  const app = createApp({
    providers: [dbProvider, cacheProvider, httpProvider, fixedSizingProvider, queueProvider, i18nProvider, telegramProvider, fakeApiProvider(fake)],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'fake' },
      i18n: { locales: ['en'] },
      telegram: {
        apiUrl: FAKE_API_URL,
        webhook,
        vault: { default: 'fake' },
        bots: { manager: { id: BOT_B.id, transport: 'polling', manager: true } },
        dbBots: { profile: { description: 'A shop bot' } },
      },
    },
    logger: jsonLogger({ write: () => undefined }),
  });
  open.push(app);
  await app.boot();
  await createTelegramTables(app.get(DB));
  await app.get(TELEGRAM_VAULT).driver().store?.({ id: BOT_B.id, name: 'manager' }, BOT_B.token);
  return { app, fake };
}

describe('BotSync', () => {
  it('sets the webhook, the menu and the profile of a bot that add() writes', async () => {
    const { app, fake } = await boot();
    const bot = await app.get(TELEGRAM_BOTS).add({ token: NEW_TOKEN, name: 'extra' });
    const calls = fake.calls.filter((c) => c.botId === bot.id).map((c) => c.method);
    expect(calls).toEqual(expect.arrayContaining(['setWebhook', 'deleteMyCommands', 'setMyDescription']));
    expect(fake.calls.find((c) => c.method === 'setWebhook')?.params).toMatchObject({ url: `https://api.example.com/tg/bots/${bot.id}` });
  });

  it('sets the webhook and the menu of a managed bot that adopt() writes', async () => {
    const { app, fake } = await boot();
    const update = makeUpdate.managedBot(TEST_USER, { id: 444444, username: 'New_Bot' }).managed_bot;
    const bot = await app.get(TELEGRAM_BOTS).adopt(BOT_B.id, update as NonNullable<typeof update>);
    const methods = fake.calls.filter((c) => c.botId === bot.id).map((c) => c.method);
    expect(methods).toEqual(expect.arrayContaining(['setWebhook', 'deleteMyCommands']));
  });

  it('keeps the row and throws telegram.bots.sync when a duty fails', async () => {
    const { app, fake } = await boot();
    fake.fail('setWebhook', { error_code: 400, description: 'Bad Request: bad webhook' });
    const error = await app
      .get(TELEGRAM_BOTS)
      .add({ token: NEW_TOKEN, name: 'extra' })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(error).toMatchObject({ code: 'telegram.bots.sync' });
    expect(await app.get(TELEGRAM_BOTS).find(333333)).toMatchObject({ name: 'extra', active: true });
  });

  it('skips the webhook without telegram.webhook.baseUrl and still sets the menu', async () => {
    const { app, fake } = await boot({ secret: MASTER });
    await app.get(TELEGRAM_BOTS).add({ token: NEW_TOKEN, name: 'extra' });
    expect(fake.calls.filter((c) => c.botId === 333333).map((c) => c.method)).not.toContain('setWebhook');
    expect(fake.callsOf('deleteMyCommands')).toHaveLength(3);
  });
});


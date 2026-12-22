// `lw tg menu sync`, `lw tg webhook set|info` and `lw tg checklist` on a booted app with a fake Bot API.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider } from '@launchwrighthq/db';
import { httpProvider } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { queueProvider } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { defineFeature, TELEGRAM, TELEGRAM_FEATURES, telegramProvider, tgCommand, webhookSecret } from '../../../src/index.mts';
import { createTelegramTables, FAKE_API_URL, FakeBotApi } from '../../../src/testing/index.mts';
import { BOT_A, BOT_B, MASTER } from '../../support/harness.mts';
import { fakeApiProvider } from '../../support/fake-api.mts';

const open: App[] = [];

afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

async function setup() {
  const fake = new FakeBotApi();
  const app = createApp({
    providers: [dbProvider, cacheProvider, httpProvider, queueProvider, i18nProvider, telegramProvider, fakeApiProvider(fake)],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'fake' },
      i18n: { locales: ['en'] },
      telegram: {
        apiUrl: FAKE_API_URL,
        webhook: { secret: MASTER, baseUrl: 'https://api.example.com' },
        bots: {
          brand: { token: BOT_A.token, setup: { splash: { icon: 'art/icon.svg', colour: '#112233' } }, checklist: { groups: true, groupPrivacy: true, splashScreen: true }, profile: { name: 'Brand' } },
          manager: { token: BOT_B.token, transport: 'polling', checklist: { inlineMode: false } },
        },
      },
    },
    logger: jsonLogger({ write: () => undefined }),
  });
  open.push(app);
  await app.boot();
  await createTelegramTables(app.get(DB));
  app.get(TELEGRAM_FEATURES).add(defineFeature({ name: 'core', commands: { start: () => undefined }, menu: [{ command: 'start', description: 'telegram.cmd.start', priority: 1 }] }));
  app.get(TELEGRAM).reset();
  const out: string[] = [];
  const err: string[] = [];
  return { app, fake, out, err, opts: { app, out: (l: string) => void out.push(l), err: (l: string) => void err.push(l) } };
}

describe('lw tg', () => {
  it('menu sync sets the menu and the profile, then reports them unchanged', async () => {
    const { fake, out, opts } = await setup();
    expect(await tgCommand.run(['menu', 'sync', 'brand'], opts)).toBe(0);
    expect(out).toEqual(['brand default * set', 'brand all_group_chats * set', 'brand all_chat_administrators * set', 'brand name * set']);
    expect(fake.callsOf('setMyCommands')).toEqual([
      { commands: [{ command: 'start', description: 'telegram.cmd.start' }] },
      { commands: [{ command: 'start', description: 'telegram.cmd.start' }], scope: { type: 'all_group_chats' } },
      { commands: [{ command: 'start', description: 'telegram.cmd.start' }], scope: { type: 'all_chat_administrators' } },
    ]);
    expect(fake.callsOf('setMyName')).toEqual([{ name: 'Brand' }]);
    out.length = 0;
    expect(await tgCommand.run(['menu', 'sync', 'brand'], opts)).toBe(0);
    expect(out).toEqual(['brand default * unchanged', 'brand all_group_chats * unchanged', 'brand all_chat_administrators * unchanged', 'brand name * unchanged']);
  });

  it('webhook set sets each webhook bot with its derived secret; info prints the state, not the secret', async () => {
    const { fake, out, opts } = await setup();
    expect(await tgCommand.run(['webhook', 'set'], opts)).toBe(0);
    expect(out).toEqual([`brand https://api.example.com/tg/bots/${BOT_A.id} callback_query,message`]);
    expect(fake.callsOf('setWebhook')[0]).toMatchObject({ secret_token: webhookSecret(MASTER, BOT_A.id) });
    expect(out.join('\n')).not.toContain(webhookSecret(MASTER, BOT_A.id));
    out.length = 0;
    fake.on('getWebhookInfo', { url: 'https://api.example.com/tg/bots/111111', has_custom_certificate: false, pending_update_count: 2, last_error_message: 'Wrong response' });
    expect(await tgCommand.run(['webhook', 'info', 'brand'], opts)).toBe(0);
    expect(out).toEqual(['brand url=https://api.example.com/tg/bots/111111 pending=2 last_error="Wrong response"']);
  });

  it('checklist prints the BotFather steps and exits 1 while one is to do', async () => {
    const { out, opts } = await setup();
    expect(await tgCommand.run(['checklist'], opts)).toBe(0);
    expect(out).toEqual([
      'brand (@bot111111_bot)',
      '  [done] Allow groups: on (BotFather: Bot Settings > Allow Groups?)',
      '  [done] Group privacy: on (BotFather: Bot Settings > Group Privacy)',
      '  [manual] Splash screen: on (BotFather: Bot Settings > Configure Mini App > Configure Splash Screen)',
      'manager (@bot222222_bot)',
      '  [done] Inline mode: off (BotFather: Bot Settings > Inline Mode)',
    ]);
  });

  it('checklist shows a step that the setup receipt proves as done, and as to do after a config change', async () => {
    const { out, opts } = await setup();
    const root = await tmpDir();
    await mkdir(join(root, 'infra/telegram/local'), { recursive: true });
    const receipt = (colour: string) => ({ bot: 'brand', username: 'bot111111_bot', steps: { splash: { values: { colour }, files: { 'art/icon.svg': 'a'.repeat(64) }, at: '2026-01-02T03:04:05.000Z' } } });
    const file = join(root, 'infra/telegram/local/brand.json');
    await writeFile(file, JSON.stringify(receipt('#112233')));
    expect(await tgCommand.run(['checklist', 'brand'], { ...opts, cwd: root })).toBe(0);
    expect(out.at(-1)).toBe('  [done] Splash screen: on (receipt of 2026-01-02)');
    await writeFile(file, JSON.stringify(receipt('#445566')));
    expect(await tgCommand.run(['checklist', 'brand'], { ...opts, cwd: root })).toBe(1);
    expect(out.at(-1)).toContain('[todo] Splash screen');
  });

  it('checklist exits 1 when a step is to do', async () => {
    const { fake, opts } = await setup();
    fake.on('getMe', (_p, call) => ({ id: call.botId, is_bot: true, username: 'x', can_join_groups: false }));
    expect(await tgCommand.run(['checklist', 'brand'], opts)).toBe(1);
  });

  it('prints the usage for an unknown subcommand and names an unknown bot', async () => {
    const { err, opts } = await setup();
    expect(await tgCommand.run(['nope'], opts)).toBe(2);
    expect(err[0]).toMatch(/^usage: lw tg menu sync/);
    await expect(tgCommand.run(['menu', 'sync', 'ghost'], opts)).rejects.toMatchObject({ code: 'telegram.command.bot' });
  });
});

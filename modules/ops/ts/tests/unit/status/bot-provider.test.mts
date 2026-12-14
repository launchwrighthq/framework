import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, BootError, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import * as telegram from '@launchwrighthq/telegram';
import * as observe from '@launchwrighthq/observe';
import { afterEach, describe, expect, it } from 'vitest';
import { opsProvider } from '../../../src/index.mts';
import { opsTables } from '../../../src/schema.mts';
import {
  type ObservePeer,
  observePeer,
  opsStatusBotProvider,
  opsStatusProvider,
  STATUS_BOT,
  statusTables,
  type TelegramPeer,
  telegramPeer,
} from '../../../src/status/index.mts';
import { HOME } from '../../support/router.mts';
import { command, OWNER, replies, STATUS_BOT_ID, STATUS_BOT_TOKEN, telegramParts } from '../../support/status-bot.mts';

const silent = jsonLogger({ write: () => undefined });
const apps: App[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.shutdown();
});

/**
 * An app with the status bot provider. A provider named `telegram` binds the runtime parts of the
 * test, and a runtime stand-in that records each `startPolling`.
 */
function botApp(opsStatus: Record<string, unknown>, secrets: Record<string, string> = { TG_STATUS_TOKEN: STATUS_BOT_TOKEN }) {
  const parts = telegramParts();
  const polled: Array<string[] | undefined> = [];
  const runtime = {
    startPolling: async (names?: string[]) => {
      polled.push(names);
      return [];
    },
  } as unknown as telegram.TelegramRuntime;
  const telegramStandIn = provider({
    name: 'telegram',
    register: (a) => {
      a.instance(telegram.TELEGRAM_BOTS, parts.registry);
      a.instance(telegram.TELEGRAM_FEATURES, parts.features);
      a.instance(telegram.TELEGRAM, runtime);
    },
  });
  const app = createApp({
    providers: [dbProvider, queueProvider, secretsProvider, telegramStandIn, opsProvider, opsStatusProvider, opsStatusBotProvider],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'fake' },
      secrets: { default: 'fake', drivers: { fake: { values: secrets } } },
      ops: { alerts: { default: 'fake' } },
      opsStatus: { chatId: HOME, botToken: { secret: 'TG_STATUS_TOKEN' }, owners: [OWNER.id], ...opsStatus },
    },
    logger: silent,
  });
  apps.push(app);
  return { app, parts, polled };
}

describe('opsStatusBotProvider', () => {
  it('attaches the status bot with the token of opsStatus.botToken and starts its poller', async () => {
    const { app, parts, polled } = botApp({});
    await app.boot();
    await createTables(app.get(DB), [...statusTables, ...opsTables]);
    expect(await parts.registry.byName(STATUS_BOT)).toMatchObject({ id: STATUS_BOT_ID, kind: 'static', transport: 'polling' });
    expect(parts.features.forBot(STATUS_BOT).map((f) => f.name)).toEqual(['ops-status']);
    expect(polled).toEqual([[STATUS_BOT]]);
    // No observe module in this app, so /errors answers one line.
    await parts.runtime.process((await parts.registry.byName(STATUS_BOT))!, command('/errors', OWNER));
    expect(replies(parts)).toEqual(['The observe module is not in this app, so /errors cannot read the logs.']);
  });

  it('starts no poller with the webhook transport', async () => {
    const { app, parts, polled } = botApp({ transport: 'webhook' });
    await app.boot();
    expect(await parts.registry.byName(STATUS_BOT)).toMatchObject({ transport: 'webhook' });
    expect(polled).toEqual([]);
  });

  it('fails boot when the secrets store lacks the bot token', async () => {
    const { app } = botApp({}, {});
    const err = await app.boot().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).message).toContain('opsStatus.botToken');
  });
});

describe('status bot peers', () => {
  it('load the telegram and observe modules that the interfaces describe', async () => {
    const tg: TelegramPeer = telegram;
    const ob: ObservePeer = observe;
    expect(await telegramPeer()).toBe(tg);
    expect(await observePeer()).toBe(ob);
  });
});

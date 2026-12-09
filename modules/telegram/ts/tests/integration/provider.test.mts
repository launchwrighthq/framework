// The provider on the fake Telegram server and the test Postgres:
// `/version` answers the admin role only, and two replicas that boot one release sync the menu once.
import { cacheProvider } from '@launchwrighthq/cache';
import { createDb, type Db, dbProvider } from '@launchwrighthq/db';
import { sourceDatabase } from '@launchwrighthq/db/testing';
import { httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, jsonLogger, type Stamp } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { releaseMenuKey } from '../../src/menu/services/release-sync.mts';
import { versionText } from '../../src/services/version.mts';
import { type FakeTelegram, serveFakeTelegram, telegramTestTables } from '../../src/testing/index.mts';
import { TELEGRAM, TELEGRAM_RELEASE_MENU, TELEGRAM_SESSIONS } from '../../src/tokens.mts';
import { telegramProvider } from '../../src/provider.mts';
import { later, warmFetch } from '../support/later.mts';

const URL = await sourceDatabase({ tables: telegramTestTables }, undefined, import.meta.filename);
const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const BOT = { username: 'brand_bot', token: TOKEN };
const ADMIN = { id: 'admin', telegramId: 5001, firstName: 'Grace' };
const GUEST = { id: 'guest', telegramId: 5002, firstName: 'Ivan' };
const STAMP: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07Z' };
const ENV = 'staging';

let fake: FakeTelegram;
let setupDb: Db;

beforeAll(warmFetch);

beforeEach(async () => {
  setupDb = await createDb({ driver: 'pg', url: URL });
  later(() => setupDb.close());
  // The worker database outlives a run: start every test with no menu hash and no release record.
  await setupDb.execute(sql`delete from telegram_sessions`);
  await setupDb.execute(sql`delete from queue_inbound`);
  fake = await serveFakeTelegram({ env: 'development', bots: [BOT], personas: [ADMIN, GUEST] });
  later(() => fake.close());
});

async function replica(): Promise<App> {
  const app = createApp({
    providers: [dbProvider, cacheProvider, httpProvider, fixedSizingProvider, queueProvider, i18nProvider, telegramProvider],
    config: {
      stamp: STAMP,
      db: { driver: 'pg', url: URL },
      queue: { default: 'fake' },
      i18n: { locales: ['en'] },
      telegram: {
        apiUrl: fake.url,
        bots: { brand: { token: TOKEN, transport: 'polling' } },
        sessions: { default: 'db' },
        access: { roles: { superadmin: [ADMIN.telegramId] } },
        polling: { timeoutSec: 1, idleMs: 10, standbyMs: 50, rescanMs: 0 },
      },
    },
    env: ENV,
    logger: jsonLogger({ write: () => undefined }),
  });
  later(() => app.shutdown());
  await app.boot();
  return app;
}

async function send(persona: string, text: string): Promise<void> {
  const res = await fetch(`${fake.url}/__tg/api/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bot: BOT.username, persona, text }) });
  expect(await res.json()).toMatchObject({ ok: true });
}

async function texts(persona: string): Promise<Array<string | undefined>> {
  const state = (await (await fetch(`${fake.url}/__tg/api/state?bot=${BOT.username}&persona=${persona}`)).json()) as { chat: { messages: Array<{ text?: string }> } };
  return state.chat.messages.map((m) => m.text);
}

describe('telegramProvider on the fake Telegram server', () => {
  it('answers /version for the admin role and ignores it from another user', async () => {
    const app = await replica();
    await app.get(TELEGRAM).startPolling();
    await send(GUEST.id, '/version');
    await send(ADMIN.id, '/version');
    await vi.waitFor(async () => expect(await texts(ADMIN.id)).toEqual(['/version', versionText(STAMP, ENV)]));
    expect(await texts(GUEST.id)).toEqual(['/version']);
  });

  it('syncs the menu once when two replicas boot one release', async () => {
    const apps = await Promise.all([replica(), replica()]);
    const outcomes = await Promise.all(apps.map((app) => app.get(TELEGRAM_RELEASE_MENU).settled()));
    expect(outcomes.map((o) => o?.action).sort()).toEqual(['skipped', 'synced']);
    expect(fake.api.callsOf('setMyCommands')).toEqual([{ commands: [{ command: 'version', description: 'Version and release' }], scope: { type: 'chat', chat_id: ADMIN.telegramId } }]);
    expect(await apps[0]?.get(TELEGRAM_SESSIONS).driver().get(releaseMenuKey(STAMP.release))).toMatchObject({ bots: 1 });

    const third = await replica();
    expect(await third.get(TELEGRAM_RELEASE_MENU).settled()).toEqual({ action: 'skipped', release: STAMP.release, reason: 'done' });
    expect(fake.api.callsOf('setMyCommands')).toHaveLength(1);
  });
});

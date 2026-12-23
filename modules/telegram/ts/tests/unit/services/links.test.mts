// One-time deep links: mint, spend through /start, expiry, the conflict that keeps the token, and
// the hash that is the only stored form.
import type { Db } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { links } from '../../../src/schema.mts';
import { linksFeature, TelegramLinks } from '../../../src/services/links.mts';
import { BotUserStore } from '../../../src/services/users.mts';
import { createTelegramTestDb, makeUpdate, TEST_USER } from '../../../src/testing/index.mts';
import { BOT_A, type Harness, harness } from '../../support/harness.mts';

const TTL_MS = 30 * 60_000;

let db: Db;
let clock: ReturnType<typeof fakeClock>;
let h: Harness;
let service: TelegramLinks;
let users: BotUserStore;

beforeEach(async () => {
  db = await createTelegramTestDb();
  clock = fakeClock('2026-11-13T10:00:00Z');
  users = new BotUserStore(() => db);
  service = new TelegramLinks({ db: () => db, clock, bot: async (id) => h.registry.get(id), ttlMs: TTL_MS });
  h = harness({ db, features: [linksFeature({ links: () => service })] });
});

afterEach(async () => {
  await db.close();
});

async function start(token: string, from = TEST_USER) {
  await h.runtime.process((await h.registry.get(BOT_A.id))!, makeUpdate.message(`/start ${token}`, { from }));
  return (h.api.callsOf('sendMessage').at(-1) as { text: string } | undefined)?.text;
}

describe('TelegramLinks', () => {
  it('mints a t.me link and stores only the hash of the token', async () => {
    const minted = await service.mint('app-user-1', BOT_A.id);
    expect(minted.url).toBe(`https://t.me/brand_bot?start=${minted.token}`);
    const [row] = await db.select().from(links);
    expect(row?.tokenSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.tokenSha256).not.toContain(minted.token);
  });

  it('links the Telegram user to the app user on /start with the token', async () => {
    const { token } = await service.mint('app-user-1', BOT_A.id);
    expect(await start(token)).toBe('Your Telegram account is linked.');
    expect((await users.get(BOT_A.id, TEST_USER.id))?.userId).toBe('app-user-1');
    expect(await db.select().from(links)).toEqual([]);
  });

  it('refuses a token after its time', async () => {
    const { token } = await service.mint('app-user-1', BOT_A.id);
    await clock.advance(TTL_MS);
    expect(await start(token)).toBe('This link has expired. Open a new link from the app.');
    expect((await users.get(BOT_A.id, TEST_USER.id))?.userId ?? null).toBeNull();
  });

  it('refuses a Telegram user that another app user holds and keeps the token', async () => {
    await service.spend((await h.registry.get(BOT_A.id))!, (await service.mint('app-user-0', BOT_A.id)).token, TEST_USER.id, TEST_USER.id);
    const { token } = await service.mint('app-user-1', BOT_A.id);
    expect(await start(token)).toBe('This Telegram account is linked to another account. Unlink it there first.');
    expect(await db.select().from(links)).toHaveLength(1);
  });

  it('keeps a spent and a replaced token out of the start payload of the user', async () => {
    const tracked = harness({ db, users, features: [linksFeature({ links: () => service })] });
    const bot = (await tracked.registry.get(BOT_A.id))!;
    const open = (payload: string) => tracked.runtime.process(bot, makeUpdate.command('start', payload));
    const replaced = await service.mint('app-user-1', BOT_A.id);
    const spent = await service.mint('app-user-1', BOT_A.id);
    for (const { token } of [spent, spent, replaced]) await open(token);
    expect((await users.get(BOT_A.id, TEST_USER.id))?.startPayload).toBeNull();
    await open('spring');
    expect((await users.get(BOT_A.id, TEST_USER.id))?.startPayload).toBe('spring');
  });

  it('ends the older token of a user at the next mint', async () => {
    const first = await service.mint('app-user-1', BOT_A.id);
    await service.mint('app-user-1', BOT_A.id);
    expect(await start(first.token)).toBe('This link has expired. Open a new link from the app.');
  });
});

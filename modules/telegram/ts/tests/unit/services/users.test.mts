// The bot users table: the runtime records private chats with the tenant of the bot, `page` reads
// only one tenant and bot, and the notify resolver gives the chats of linked app users per tenant.
import type { Db } from '@launchwrighthq/db';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineFeature } from '../../../src/engine/services/feature.mts';
import { links } from '../../../src/schema.mts';
import { BotUserStore, telegramRecipients } from '../../../src/services/users.mts';
import { createTelegramTestDb, makeUpdate } from '../../../src/testing/index.mts';
import { BOT_A, BOT_B, harness } from '../../support/harness.mts';

const TENANT_A = '00000000-0000-4000-8000-00000000000a';
const TENANT_B = '00000000-0000-4000-8000-00000000000b';
const bots = [
  { name: BOT_A.name, id: BOT_A.id, username: 'brand_bot', transport: 'webhook' as const, manager: false, tenantId: TENANT_A },
  { name: BOT_B.name, id: BOT_B.id, username: 'other_bot', transport: 'webhook' as const, manager: false, tenantId: TENANT_B },
];
const user = (id: number, language_code = 'en') => ({ id, is_bot: false, first_name: `U${id}`, language_code });

let db: Db;
let users: BotUserStore;

beforeEach(async () => {
  db = await createTelegramTestDb();
  users = new BotUserStore(() => db);
});
afterEach(async () => {
  await db.close();
});

const echo = defineFeature({ name: 'echo', messages: [{ priority: 0, run: async () => undefined }] });

describe('runtime', () => {
  it('records the user of a private chat with the tenant of the bot, and not a group chat', async () => {
    const h = harness({ db, bots, users, features: [echo] });
    const a = await h.registry.get(BOT_A.id);
    const b = await h.registry.get(BOT_B.id);
    await h.runtime.process(a!, makeUpdate.message('hi', { from: user(501) }));
    await h.runtime.process(b!, makeUpdate.message('hi', { from: user(601, 'ru') }));
    await h.runtime.process(a!, makeUpdate.message('hi', { from: user(701), chat: { id: -100, type: 'group' } }));
    expect(await users.page({ tenantId: TENANT_A, botId: BOT_A.id }, null, 10)).toEqual([{ tgUserId: 501, chatId: 501, locale: 'en' }]);
    expect(await users.page({ tenantId: TENANT_B, botId: BOT_B.id }, null, 10)).toEqual([{ tgUserId: 601, chatId: 601, locale: 'ru' }]);
  });
});

describe('user facts', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
  const seen = { botId: BOT_A.id, tenantId: TENANT_A, tgUserId: 81, chatId: 81 };
  const facts = async () => {
    const row = await users.get(BOT_A.id, 81);
    return [row?.startPayload, row?.isPremium, row?.lastSeenAt];
  };

  it('keeps the first start payload and the Premium state from the updates of a private chat', async () => {
    const h = harness({ db, bots, users, features: [echo] });
    const a = (await h.registry.get(BOT_A.id))!;
    const premium = { ...user(81), is_premium: true };
    await h.runtime.process(a, makeUpdate.message('hi', { from: premium }));
    expect(await facts()).toEqual([null, true, expect.any(Date)]);
    await h.runtime.process(a, makeUpdate.command('start', 'not a payload', { from: premium }));
    await h.runtime.process(a, makeUpdate.command('start', 'spring', { from: premium }));
    await h.runtime.process(a, makeUpdate.command('start', 'summer', { from: user(81) }));
    expect(await facts()).toEqual(['spring', false, expect.any(Date)]);
  });

  it('moves the last seen time at most once a minute, and never back', async () => {
    await users.record(seen, at(10));
    await users.record(seen, new Date(at(10).getTime() + 59_000));
    expect((await facts())[2]).toEqual(at(10));
    await users.record(seen, at(11));
    expect((await facts())[2]).toEqual(at(11));
    // Another replica with an older update.
    await new BotUserStore(() => db).record(seen, at(5));
    expect((await facts())[2]).toEqual(at(11));
  });

  it('keeps the known facts when a caller does not give them', async () => {
    await users.record({ ...seen, isPremium: true, startPayload: 'spring' }, at(0));
    await new BotUserStore(() => db).record({ ...seen, startPayload: 'summer' }, at(5));
    expect(await facts()).toEqual(['spring', true, at(5)]);
  });

  it('never stores a live link token as the start payload', async () => {
    const token = 'live-link-token-of-an-app-user_1';
    await db.insert(links).values({ tenantId: TENANT_A, botId: BOT_A.id, userId: 'u1', tokenSha256: sha256(token), expiresAt: at(60) });
    await users.record({ ...seen, startPayload: token }, at(0));
    expect((await facts())[0]).toBeNull();
    await users.record({ ...seen, startPayload: 'a-long-campaign-name-of-spring' }, at(0));
    expect((await facts())[0]).toBe('a-long-campaign-name-of-spring');
  });
});

describe('BotUserStore.page', () => {
  it('reads the users of one tenant on one bot, in pages after a cursor', async () => {
    for (const id of [11, 12, 13]) await users.record({ botId: BOT_A.id, tenantId: TENANT_A, tgUserId: id, chatId: id });
    for (const id of [21, 22]) await users.record({ botId: BOT_B.id, tenantId: TENANT_B, tgUserId: id, chatId: id });
    // A row of tenant B on bot A, as after the bot moved to another tenant: tenant A never reads it.
    await users.record({ botId: BOT_A.id, tenantId: TENANT_B, tgUserId: 14, chatId: 14, locale: 'ru' });
    const scope = { tenantId: TENANT_A, botId: BOT_A.id };
    const first = await users.page(scope, null, 2);
    const second = await users.page(scope, first.at(-1)?.tgUserId ?? null, 2);
    expect([...first, ...second].map((u) => u.chatId)).toEqual([11, 12, 13]);
  });
});

describe('telegramRecipients', () => {
  it('gives the chats of linked app users, per tenant, and leaves out unknown ids', async () => {
    await users.record({ botId: BOT_A.id, tenantId: TENANT_A, tgUserId: 31, chatId: 31, locale: 'de' });
    await users.record({ botId: BOT_B.id, tenantId: TENANT_B, tgUserId: 32, chatId: 32 });
    await users.link(BOT_A.id, 31, 'user-a');
    await users.link(BOT_B.id, 32, 'user-b');
    const resolver = telegramRecipients(() => users);
    const ctx = { tenantId: TENANT_A, channels: ['telegram'] };
    expect(await resolver.resolve(['user-a', 'user-b', 'ops'], ctx)).toEqual([{ userId: 'user-a', locale: 'de', addresses: { telegram: ['31'] } }]);
    expect(await resolver.resolve(['user-a', 'user-b'], { tenantId: null, channels: ['telegram'] })).toHaveLength(2);
    expect(await resolver.resolve(['user-a'], { tenantId: TENANT_A, channels: ['email'] })).toEqual([]);
    await users.link(BOT_A.id, 31, null);
    expect(await resolver.resolve(['user-a'], ctx)).toEqual([]);
  });
});

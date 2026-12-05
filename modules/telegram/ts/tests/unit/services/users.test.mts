// The bot users table: the runtime records private chats with the tenant of the bot, `page` reads
// only one tenant and bot, and the notify resolver gives the chats of linked app users per tenant.
import type { Db } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineFeature } from '../../../src/engine/services/feature.mts';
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

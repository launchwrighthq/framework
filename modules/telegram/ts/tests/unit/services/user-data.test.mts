import type { Db } from '@launchwrighthq/db';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blocked, botUsers, chats, links, roles } from '../../../src/schema.mts';
import { telegramUserDataHook } from '../../../src/services/user-data.mts';
import { createTelegramTestDb } from '../../../src/testing/index.mts';

const TENANT = '00000000-0000-4000-8000-00000000000a';
const OTHER_TENANT = '00000000-0000-4000-8000-00000000000b';
const NOW = new Date('2026-11-13T09:00:00Z');
const BOT = 111;
const ANN = { userId: 'ann', tg: 7, username: 'ann_l' };
const BOB = { userId: 'bob', tg: 8, username: 'bob_b' };

let db: Db;

beforeEach(async () => {
  db = await createTelegramTestDb();
});
afterEach(async () => {
  await db.close();
});

async function seed(p: typeof ANN, tenantId = TENANT): Promise<void> {
  await db.insert(botUsers).values({ tenantId, botId: BOT, tgUserId: p.tg, chatId: p.tg, userId: p.userId, username: p.username, locale: 'en' });
  await db.insert(blocked).values({ botId: BOT, chatId: p.tg });
  await db.insert(links).values({ tenantId, botId: BOT, userId: p.userId, tokenSha256: `sha-${p.userId}-${tenantId}`, expiresAt: NOW });
  await db.insert(chats).values({ tenantId, botId: BOT, chatId: -p.tg, type: 'group', status: 'member', subjectType: 'user', subjectId: p.userId, boundAt: NOW });
}

const erase = (tenantId = TENANT) => db.transaction((tx) => telegramUserDataHook.erase({ tx, tenantId, userId: ANN.userId, now: NOW }));

describe('telegramUserDataHook', () => {
  beforeEach(async () => {
    await seed(ANN);
    await seed(BOB);
    // Ann gave Bob his role, and holds one herself.
    await db.insert(roles).values([
      { tenantId: TENANT, tgUserId: ANN.tg, role: 'admin', grantedBy: null },
      { tenantId: TENANT, tgUserId: BOB.tg, role: 'support', grantedBy: ANN.tg },
    ]);
  });

  it('deletes the Telegram rows of the user and keeps every row of the other user', async () => {
    await erase();
    expect((await db.select().from(botUsers)).map((r) => [r.userId, r.username])).toEqual([[BOB.userId, BOB.username]]);
    expect((await db.select().from(blocked)).map((r) => r.chatId)).toEqual([BOB.tg]);
    expect((await db.select().from(links)).map((r) => r.userId)).toEqual([BOB.userId]);
    expect((await db.select().from(roles)).map((r) => [r.tgUserId, r.role, r.grantedBy])).toEqual([[BOB.tg, 'support', null]]);
  });

  it('unbinds a group chat bound to the user and keeps the chat', async () => {
    await erase();
    const rows = await db.select().from(chats).orderBy(asc(chats.chatId));
    expect(rows.map((r) => [r.chatId, r.subjectType, r.subjectId, r.boundAt])).toEqual([
      [-BOB.tg, 'user', BOB.userId, NOW],
      [-ANN.tg, null, null, null],
    ]);
  });

  it('keeps a role whose Telegram user another row of the tenant still names', async () => {
    await db.insert(botUsers).values({ tenantId: TENANT, botId: 222, tgUserId: ANN.tg, chatId: ANN.tg, userId: 'ann-second-account' });
    await erase();
    expect((await db.select().from(roles).orderBy(asc(roles.tgUserId))).map((r) => [r.tgUserId, r.grantedBy])).toEqual([
      [ANN.tg, null],
      [BOB.tg, ANN.tg],
    ]);
  });

  it('touches nothing in another tenant and is safe to run twice', async () => {
    await seed({ ...ANN, tg: 9 }, OTHER_TENANT);
    await erase();
    await erase();
    expect((await db.select().from(botUsers).orderBy(asc(botUsers.tgUserId))).map((r) => [r.tenantId, r.userId])).toEqual([
      [TENANT, BOB.userId],
      [OTHER_TENANT, ANN.userId],
    ]);
  });

  it('exports the roles and the bound chats of the user', async () => {
    const out = (await telegramUserDataHook.export?.({ tx: db, tenantId: TENANT, userId: ANN.userId, now: NOW })) as { roles: Array<{ role: string }>; chats: Array<{ chatId: number }> };
    expect(out.roles.map((r) => r.role)).toEqual(['admin']);
    expect(out.chats.map((r) => r.chatId)).toEqual([-ANN.tg]);
  });
});

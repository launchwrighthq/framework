// The account fold hook of telegram on PGlite.
import type { Db } from '@launchwrighthq/db';
import { foldTwice } from '@launchwrighthq/db/testing';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botUsers } from '../../../src/schema.mts';
import { telegramFoldHook } from '../../../src/services/fold.mts';
import { createTelegramTestDb } from '../../../src/testing/index.mts';

const TENANT = '00000000-0000-4000-8000-00000000000a';
const OTHER_TENANT = '00000000-0000-4000-8000-00000000000b';
const IDENTITY_WEIGHT = 10;
const hook = telegramFoldHook({ identityWeight: IDENTITY_WEIGHT });

let db: Db;

beforeEach(async () => {
  db = await createTelegramTestDb();
});
afterEach(async () => {
  await db.close();
});

async function insertBotUser(tgUserId: number, userId: string | null, tenantId = TENANT): Promise<void> {
  await db.insert(botUsers).values({ tenantId, botId: 111, tgUserId, chatId: tgUserId, userId });
}

describe('telegramFoldHook', () => {
  it('ranks a user with a Telegram identity by the identity weight', async () => {
    await insertBotUser(7, 'linked');
    await insertBotUser(8, 'elsewhere', OTHER_TENANT);
    expect(await hook.rank({ db, tenantId: TENANT, userId: 'linked' })).toBe(IDENTITY_WEIGHT);
    expect(await hook.rank({ db, tenantId: TENANT, userId: 'elsewhere' })).toBeNull();
    expect(await telegramFoldHook({ identityWeight: 0 }).rank({ db, tenantId: TENANT, userId: 'linked' })).toBeNull();
  });

  it('never refuses a merge', async () => {
    await insertBotUser(7, 'a');
    await insertBotUser(8, 'b');
    expect(await hook.refuse({ db, tenantId: TENANT, from: 'a', into: 'b' })).toBeNull();
  });

  it('moves the bot users of the folded user and is safe to run twice', async () => {
    await insertBotUser(7, 'from');
    await insertBotUser(8, 'into');
    await insertBotUser(9, 'from', OTHER_TENANT);
    const read = async () => (await db.select({ tg: botUsers.tgUserId, userId: botUsers.userId }).from(botUsers).orderBy(asc(botUsers.tgUserId))).map((r) => `${r.tg}:${r.userId}`);
    const { once, twice } = await foldTwice(hook, { db, tenantId: TENANT, from: 'from', into: 'into', read });
    expect(once).toEqual(['7:into', '8:into', '9:from']);
    expect(twice).toEqual(once);
  });
});

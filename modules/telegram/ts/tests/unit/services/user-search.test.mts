// The app user id arrives as a text parameter here, in place of the id column of `auth.users`,
// because `telegram` cannot depend on `auth`.
import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botUsers } from '../../../src/schema.mts';
import { telegramUserSearch } from '../../../src/services/user-search.mts';
import { createTelegramTestDb } from '../../../src/testing/index.mts';

const TENANT_A = '00000000-0000-4000-8000-00000000000a';
const TENANT_B = '00000000-0000-4000-8000-00000000000b';
const ANN = 'user-ann';

let db: Db;

beforeEach(async () => {
  db = await createTelegramTestDb();
  await db.insert(botUsers).values([
    { tenantId: TENANT_A, botId: 1, tgUserId: 501, chatId: 501, userId: ANN, username: 'Ann_Lee' },
    { tenantId: TENANT_B, botId: 1, tgUserId: 502, chatId: 502, userId: ANN, username: 'carol' },
  ]);
});
afterEach(async () => {
  await db.close();
});

async function hit(term: string, tenantId = TENANT_A, userId = ANN): Promise<boolean> {
  const { rows } = await db.execute(sql`select ${telegramUserSearch.match(term, { tenantId }, sql`${userId}`)} as hit`);
  return rows[0]?.hit === true;
}

describe('telegramUserSearch', () => {
  it('matches a part of the linked handle with no case, and escapes the like wildcards', async () => {
    expect(await hit('ann')).toBe(true);
    expect(await hit('N_L')).toBe(true);
    expect(await hit('%')).toBe(false);
    expect(await hit('ann', TENANT_A, 'user-bob')).toBe(false);
  });

  it('reads only the rows of the tenant of the list', async () => {
    expect(await hit('carol')).toBe(false);
    expect(await hit('carol', TENANT_B)).toBe(true);
  });
});

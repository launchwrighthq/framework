// The blocked set: the chats that blocked a bot, per bot, until the user starts the bot again.
import type { Db } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DbBlockedSet } from '../../../src/services/blocked.mts';
import { createTelegramTestDb } from '../../../src/testing/index.mts';

let db: Db;
beforeEach(async () => {
  db = await createTelegramTestDb();
});
afterEach(async () => {
  await db.close();
});

describe('DbBlockedSet', () => {
  it('keeps a blocked chat per bot until it is removed', async () => {
    const set = new DbBlockedSet(() => db);
    await set.add(1, 100);
    await set.add(1, 100);
    expect(await set.members(1, [100, 200])).toEqual(new Set([100]));
    expect(await set.members(2, [100])).toEqual(new Set());
    await set.remove(1, 100);
    expect(await set.members(1, [100])).toEqual(new Set());
  });
});

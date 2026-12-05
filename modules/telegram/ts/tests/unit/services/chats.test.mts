// The chats of a bot from `my_chat_member`, the binding of a group to a subject, and the reach
// facts of private chats.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TgUpdate } from '../../../src/engine/services/types.mts';
import { botUsers } from '../../../src/schema.mts';
import { ChatStore, membersFeature } from '../../../src/services/chats.mts';
import { BotUserStore } from '../../../src/services/users.mts';
import { createTelegramTestDb, makeUpdate, TEST_USER } from '../../../src/testing/index.mts';
import { BOT_A, harness } from '../../support/harness.mts';

const clock = fakeClock('2026-11-13T10:00:00Z');
const GROUP = { id: -100500, type: 'supergroup' as const, title: 'Ops' };

let db: Db;
let chats: ChatStore;
let users: BotUserStore;

beforeEach(async () => {
  db = await createTelegramTestDb();
  chats = new ChatStore(() => db, clock);
  users = new BotUserStore(() => db);
});

afterEach(async () => {
  await db.close();
});

function member(chat: { id: number; type: 'private' | 'supergroup'; title?: string }, status: string, updateId = 1): TgUpdate {
  return {
    update_id: updateId,
    my_chat_member: { chat, from: TEST_USER, date: 1, old_chat_member: { status: 'left', user: TEST_USER }, new_chat_member: { status, user: TEST_USER } },
  };
}

async function run(update: TgUpdate) {
  const h = harness({ db, features: [membersFeature({ chats: () => chats, users: () => users, clock })] });
  await h.runtime.process((await h.registry.get(BOT_A.id))!, update);
}

describe('membersFeature', () => {
  it('writes a group that the bot joins to telegram_chats', async () => {
    await run(member(GROUP, 'administrator'));
    expect(await chats.list(DEFAULT_TENANT_ID, BOT_A.id)).toMatchObject([{ chatId: GROUP.id, type: 'supergroup', title: 'Ops', status: 'administrator' }]);
  });

  it('marks a private chat blocked on kicked and clears it on member', async () => {
    await users.record({ botId: BOT_A.id, tgUserId: TEST_USER.id, chatId: TEST_USER.id });
    await run(member({ id: TEST_USER.id, type: 'private' }, 'kicked'));
    expect((await users.get(BOT_A.id, TEST_USER.id))?.blockedAt).toEqual(clock.date());
    await run(member({ id: TEST_USER.id, type: 'private' }, 'member', 2));
    expect(await users.get(BOT_A.id, TEST_USER.id)).toMatchObject({ blockedAt: null, writeAccessSource: 'member' });
  });

  it('records write access from a write_access_allowed message', async () => {
    await db.insert(botUsers).values({ tenantId: DEFAULT_TENANT_ID, botId: BOT_A.id, tgUserId: TEST_USER.id, chatId: TEST_USER.id });
    const update = makeUpdate.message('', {});
    (update.message as Record<string, unknown>).write_access_allowed = { from_request: true };
    await run(update);
    expect((await users.get(BOT_A.id, TEST_USER.id))?.writeAccessSource).toBe('write_access_allowed');
  });
});

describe('ChatStore', () => {
  it('binds a group to a subject and finds it by the subject', async () => {
    await run(member(GROUP, 'member'));
    await chats.bind(BOT_A.id, GROUP.id, { type: 'org', id: 'org-1' });
    expect((await chats.boundTo(DEFAULT_TENANT_ID, { type: 'org', id: 'org-1' })).map((c) => c.chatId)).toEqual([GROUP.id]);
  });

  it('leaves a chat that the bot left out of the bound chats', async () => {
    await run(member(GROUP, 'member'));
    await chats.bind(BOT_A.id, GROUP.id, { type: 'org', id: 'org-1' });
    await run(member(GROUP, 'left', 2));
    expect(await chats.boundTo(DEFAULT_TENANT_ID, { type: 'org', id: 'org-1' })).toEqual([]);
  });

  it('refuses to bind a chat that the bot is not in', async () => {
    await expect(chats.bind(BOT_A.id, -1, { type: 'tenant', id: DEFAULT_TENANT_ID })).rejects.toMatchObject({ code: 'telegram.chats.unknown' });
  });
});

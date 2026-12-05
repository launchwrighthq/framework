// The reach probe: sendChatAction to each bot user whose write access is unknown; an answer
// records write access, a 403 records a block.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botUsers } from '../../../src/schema.mts';
import { ReachProbe } from '../../../src/services/reach.mts';
import { BotUserStore } from '../../../src/services/users.mts';
import { createTelegramTestDb } from '../../../src/testing/index.mts';
import { BOT_A, harness } from '../../support/harness.mts';

const clock = fakeClock('2026-11-13T10:00:00Z');
const REACHABLE = 5001;
const BLOCKER = 5002;

let db: Db;

beforeEach(async () => {
  db = await createTelegramTestDb();
});

afterEach(async () => {
  await db.close();
});

function probe(batch = 10) {
  const h = harness({ db });
  const users = new BotUserStore(() => db);
  const reach = new ReachProbe({
    bots: async () => [(await h.registry.list()).find((b) => b.id === BOT_A.id)!],
    api: (id) => h.registry.api(id),
    sender: h.sender,
    users: () => users,
    clock,
    batch,
  });
  return { h, users, reach };
}

async function seed(...ids: number[]) {
  await db.insert(botUsers).values(ids.map((id) => ({ tenantId: DEFAULT_TENANT_ID, botId: BOT_A.id, tgUserId: id, chatId: id })));
}

describe('ReachProbe', () => {
  it('records write access for an answer and a block for a 403', async () => {
    await seed(REACHABLE, BLOCKER);
    const { h, users, reach } = probe();
    h.api.fail('sendChatAction', { error_code: 403, description: 'Forbidden: bot was blocked by the user' }, { match: (p) => p.chat_id === BLOCKER });
    expect(await reach.run()).toEqual({ probed: 2, reachable: 1, blocked: 1, failed: 0 });
    expect(await users.get(BOT_A.id, REACHABLE)).toMatchObject({ writeAccessSource: 'probe', writeAccessAt: clock.date() });
    expect((await users.get(BOT_A.id, BLOCKER))?.blockedAt).toEqual(clock.date());
    expect(h.api.callsOf('sendChatAction')).toContainEqual({ chat_id: REACHABLE, action: 'typing' });
  });

  it('skips users whose reach is known', async () => {
    await seed(REACHABLE);
    const { users, reach } = probe();
    await users.allowWrite(BOT_A.id, REACHABLE, 'miniapp', clock.date());
    expect(await reach.run()).toEqual({ probed: 0, reachable: 0, blocked: 0, failed: 0 });
  });

  it('probes at most batch users of a bot in one pass', async () => {
    await seed(REACHABLE, BLOCKER, 5003);
    const { reach } = probe(2);
    expect((await reach.run()).probed).toBe(2);
  });
});

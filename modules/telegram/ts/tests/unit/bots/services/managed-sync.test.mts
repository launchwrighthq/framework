// The getMe sync of managed bots: one pass per leader lock, so two replicas read each bot once.
import { type Db } from '@launchwrighthq/db';
import { leader } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MANAGED_SYNC_LOCK } from '../../../../src/bots/jobs/managed-sync.job.mts';
import { ManagedBotSync } from '../../../../src/bots/services/managed-sync.mts';
import { bots } from '../../../../src/schema.mts';
import { createTelegramTestDb, TEST_USER } from '../../../../src/testing/index.mts';
import { createdLease, type ManagedStack, managedStack, PARTNER_BOT, sendCreation } from '../../../support/managed.mts';

let db: Db;

beforeEach(async () => {
  db = await createTelegramTestDb();
});

afterEach(async () => {
  await db.close();
});

const OTHER_BOT = { id: 555555, username: 'free_pool_bot' };
const AT = new Date('2026-12-14T06:00:00.000Z');

function replica(s: ManagedStack): ManagedBotSync {
  return new ManagedBotSync({ db: () => db, registry: s.h.registry, lock: () => leader(MANAGED_SYNC_LOCK, db), owners: { hooks: s.hooks, leases: s.leases }, clock: { date: () => AT } });
}

function getMeCalls(s: ManagedStack): number[] {
  return s.h.api.calls.filter((c) => c.method === 'getMe').map((c) => c.botId);
}

describe('ManagedBotSync', () => {
  it('reads each managed bot once when two replicas run the pass together', async () => {
    const s = managedStack(db);
    await sendCreation(s, TEST_USER, PARTNER_BOT);
    await sendCreation(s, TEST_USER, OTHER_BOT);
    s.h.api.describeBot(PARTNER_BOT.id, { username: 'renamed_partner_bot', firstName: 'Renamed' });
    const before = getMeCalls(s).length;
    expect(await Promise.all([replica(s).run(), replica(s).run()])).toEqual([
      { ran: true, read: 2, failed: 0 },
      { ran: false, read: 0, failed: 0 },
    ]);
    expect(getMeCalls(s).slice(before)).toEqual([PARTNER_BOT.id, OTHER_BOT.id]);
    const [row] = await db.select().from(bots).where(eq(bots.botId, PARTNER_BOT.id));
    expect(row).toMatchObject({ username: 'renamed_partner_bot', firstName: 'Renamed', syncedAt: AT });
    // The lock is free again after the pass.
    expect(await replica(s).run()).toEqual({ ran: true, read: 2, failed: 0 });
  });

  it('counts a bot whose token Telegram refuses and reads the others', async () => {
    const s = managedStack(db);
    await sendCreation(s, TEST_USER, PARTNER_BOT);
    await sendCreation(s, TEST_USER, OTHER_BOT);
    s.h.api.fail('getMe', { error_code: 401, description: 'Unauthorized' }, { times: 1 });
    expect(await replica(s).run()).toEqual({ ran: true, read: 1, failed: 1 });
    const [row] = await db.select().from(bots).where(eq(bots.botId, OTHER_BOT.id));
    expect(row?.syncedAt).toEqual(AT);
  });

  it('gives the names it read to the owner of the active lease of the bot', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    await sendCreation(s, TEST_USER, OTHER_BOT);
    s.h.api.describeBot(PARTNER_BOT.id, { username: 'renamed_partner_bot', firstName: 'Renamed' });
    expect(await replica(s).run()).toEqual({ ran: true, read: 2, failed: 0 });
    expect(s.log.synced).toEqual([{ lease: lease.id, username: 'renamed_partner_bot', firstName: 'Renamed' }]);
  });
});

import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claims, REFERRAL_CLAIMS, REFERRAL_REWARDS, REWARD_FOLDER, rewards, rewardTotals } from '../../../src/index.mts';
import { insertChain, insertClaim } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
/** A invited B, B invited C, C invited D, and B also invited E. Each of B to E paid once. */
let ids: Record<'A' | 'B' | 'C' | 'D' | 'E', string>;
beforeEach(async () => {
  t = await rewardsApp();
  const [A, B, C, D] = (await insertChain(t.db, 4)) as [string, string, string, string];
  const E = (await insertClaim(t.db, { inviterId: B, state: 'confirmed' })).inviteeId;
  ids = { A, B, C, D, E };
  for (const payer of [B, C, D, E]) {
    await t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: randomUUID(), sourceUserId: payer, bases: [{ kind: 'money', amount: 10_000 }] });
  }
});
afterEach(async () => {
  await t.close();
});

const nameOf = (id: string): string => Object.entries(ids).find(([, v]) => v === id)?.[0] ?? id;

/** The live rewards as `<earner> from <payer>`. */
async function live(): Promise<string[]> {
  const rows = await t.db.select().from(rewards).where(isNull(rewards.cancelledAt));
  return rows.map((r) => `${nameOf(r.earnerId)} from ${nameOf(r.sourceUserId)}`).sort();
}

const claimIdOf = async (inviteeId: string): Promise<string> => (await t.db.select().from(claims).where(eq(claims.inviteeId, inviteeId)))[0]?.id ?? '';
const reject = async (inviteeId: string) => t.app.get(REFERRAL_CLAIMS).reject(TENANT, await claimIdOf(inviteeId), { actorId: 'op-1', reason: 'A bought account' });

describe('ClaimService.reject of a confirmed claim', () => {
  it.each([
    { invitee: 'B', kept: ['B from C', 'B from D', 'B from E', 'C from D'] },
    { invitee: 'C', kept: ['A from B', 'A from E', 'B from E', 'C from D'] },
    { invitee: 'D', kept: ['A from B', 'A from C', 'A from E', 'B from C', 'B from E'] },
  ] as const)('cancels each reward that came through the claim of $invitee, at every level, and no other', async ({ invitee, kept }) => {
    await reject(ids[invitee]);
    expect(await live()).toEqual(kept);
  });

  it('lowers the folded totals of every earner above the claim', async () => {
    await t.app.get(REWARD_FOLDER).fold();
    await reject(ids.C);
    await t.app.get(REWARD_FOLDER).fold();
    const rows = await t.db.select().from(rewardTotals).where(and(inArray(rewardTotals.userId, [ids.A, ids.B, ids.C]), eq(rewardTotals.kind, 'money')));
    // A keeps 1000 from B and 500 from E, B keeps 1000 from E, C keeps 1000 from D.
    expect(Object.fromEntries(rows.map((r) => [nameOf(r.userId), r.earned - r.cancelled]))).toEqual({ A: 1500, B: 1000, C: 1000 });
  });

  it('cancels in the transaction of the rejection, so a rollback keeps every reward', async () => {
    const claimId = await claimIdOf(ids.C);
    const before = await live();
    let inside = 0;
    const failed = t.db.transaction(async (tx) => {
      await t.app.get(REFERRAL_CLAIMS).reject(TENANT, claimId, { actorId: 'op-1', reason: 'Spam' }, { tx });
      inside = (await tx.select().from(rewards).where(isNull(rewards.cancelledAt))).length;
      throw new Error('a later write refused');
    });
    await expect(failed).rejects.toThrow('a later write refused');
    expect([inside, await live()]).toEqual([4, before]);
  });

  it('ends for claims that form a loop', async () => {
    const [x, y] = [randomUUID(), randomUUID()];
    const first = await insertClaim(t.db, { inviterId: x, inviteeId: y, state: 'confirmed' });
    await insertClaim(t.db, { inviterId: y, inviteeId: x, state: 'confirmed' });
    expect(await t.app.get(REFERRAL_CLAIMS).reject(TENANT, first.id, { actorId: 'op-1', reason: 'Spam' })).toMatchObject({ state: 'rejected' });
  });
});

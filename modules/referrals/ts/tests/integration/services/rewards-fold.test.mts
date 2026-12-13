import { and, inArray, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { RewardFolder, rewards, rewardTotals } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { postgres, TENANT } from '../../support/postgres.mts';
import { rewardServices } from '../../support/rewards-pg.mts';

const pg = await postgres();

describe('RewardFolder on Postgres', () => {
  it('folds each reward once when two replicas fold at the same time', async () => {
    const ids = await insertChain(pg.admin, 6);
    const { rewards: service } = rewardServices(pg.admin);
    for (let i = 0; i < 40; i += 1) {
      await service.accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: `p${i}`, sourceUserId: ids[5] as string, bases: [{ kind: 'money', amount: 10_000 + i }] });
    }
    const [a, b] = [await pg.pool(), await pg.pool()];
    const counts = await Promise.all([new RewardFolder(a).fold(16), new RewardFolder(b).fold(16)]);
    const live = await pg.admin.select().from(rewards).where(and(isNull(rewards.cancelledAt), inArray(rewards.earnerId, ids)));
    const sums = new Map<string, number>();
    for (const r of live) sums.set(r.earnerId, (sums.get(r.earnerId) ?? 0) + r.amount);
    expect({ folded: counts[0] + counts[1], totals: new Map((await pg.admin.select().from(rewardTotals).where(inArray(rewardTotals.userId, ids))).map((r) => [r.userId, r.earned])) }).toEqual({ folded: live.length, totals: sums });
  });

  it('counts a refund that races a fold exactly once', async () => {
    const ids = await insertChain(pg.admin, 2);
    const { rewards: service } = rewardServices(pg.admin);
    await service.accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: 'race', sourceUserId: ids[1] as string, bases: [{ kind: 'money', amount: 10_000 }] });
    const [a, b] = [await pg.pool(), await pg.pool()];
    await Promise.all([new RewardFolder(a).fold(), rewardServices(b).rewards.cancelSource(TENANT, 'payment', 'race')]);
    await new RewardFolder(pg.admin).fold();
    const [row] = (await pg.admin.select().from(rewardTotals)).filter((r) => r.userId === ids[0]);
    // Either the fold saw the reward first (earned and then cancelled), or the refund did (no total).
    expect(row === undefined || row.earned === row.cancelled).toBe(true);
  });
});

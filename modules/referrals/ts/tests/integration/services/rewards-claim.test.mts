import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { RewardFolder, rewardClaims } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { postgres, TENANT } from '../../support/postgres.mts';
import type { Payout } from '../../support/rewards.mts';
import { rewardServices } from '../../support/rewards-pg.mts';

const pg = await postgres();

describe('RewardClaimService on Postgres', () => {
  it('pays once when two replicas take one key at the same time', async () => {
    const ids = await insertChain(pg.admin, 2);
    const earner = ids[0] as string;
    await rewardServices(pg.admin).rewards.accrue({ tenantId: TENANT, sourceKind: 'game', sourceId: 'g-race', sourceUserId: ids[1] as string, bases: [{ kind: 'points', amount: 50_000 }] });
    await new RewardFolder(pg.admin).fold();
    const paid: Payout[] = [];
    const [a, b] = [await pg.pool(), await pg.pool()];
    const out = await Promise.all([rewardServices(a, paid).claims.claim(TENANT, earner, 'press-1'), rewardServices(b, paid).claims.claim(TENANT, earner, 'press-1')]);
    expect({
      replays: out.map((o) => o.replay).sort(),
      payouts: paid.map((p) => p.units),
      rows: (await pg.admin.select().from(rewardClaims).where(eq(rewardClaims.userId, earner))).length,
    }).toEqual({ replays: [false, true], payouts: [5], rows: 1 });
  });
});

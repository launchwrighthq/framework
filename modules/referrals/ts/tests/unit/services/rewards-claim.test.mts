import { randomUUID } from 'node:crypto';
import { asTenant } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REFERRAL_REWARDS, REWARD_CLAIMS, REWARD_FOLDER, rewardClaims, rewardTotals } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
let earner: string;
beforeEach(async () => {
  t = await rewardsApp();
  const ids = await insertChain(t.db, 2);
  earner = ids[0] as string;
  // 12 500 thousandths of a point at 10% is 1 250, and 10 000 cents at 10% is 1 000 cents.
  await t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'game', sourceId: 'g1', sourceUserId: ids[1] as string, bases: [{ kind: 'points', amount: 12_500 }] });
  await t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId: 'p1', sourceUserId: ids[1] as string, bases: [{ kind: 'money', amount: 10_000 }] });
  await t.app.get(REWARD_FOLDER).fold();
});
afterEach(async () => {
  await t.close();
});

const totals = async () => new Map((await t.db.select().from(rewardTotals).where(eq(rewardTotals.userId, earner))).map((r) => [r.kind, r.claimed]));

describe('RewardClaimService.claim', () => {
  it('pays the whole points through the payout writer, as the tenant, and keeps the fraction', async () => {
    const out = await asTenant(randomUUID(), () => t.app.get(REWARD_CLAIMS).claim(TENANT, earner, 'k1'));
    expect({ amounts: out.amounts, paid: t.paid.map((p) => ({ userId: p.userId, units: p.units, amount: p.amount, claimId: p.claimId, ambient: p.ambient })) }).toEqual({
      amounts: { points: 1000 },
      paid: [{ userId: earner, units: 1, amount: 1000, claimId: out.claim?.id, ambient: TENANT }],
    });
    expect((await totals()).get('points')).toBe(1000);
  });

  it('pays once when the client sends one key twice', async () => {
    const claims = t.app.get(REWARD_CLAIMS);
    const first = await claims.claim(TENANT, earner, 'k1');
    const second = await claims.claim(TENANT, earner, 'k1');
    expect({ replay: second.replay, id: second.claim?.id, payouts: t.paid.length, rows: (await t.db.select().from(rewardClaims)).length }).toEqual({ replay: true, id: first.claim?.id, payouts: 1, rows: 1 });
  });

  it('leaves money to claim because money has no payout writer', async () => {
    await t.app.get(REWARD_CLAIMS).claim(TENANT, earner, 'k1');
    expect((await totals()).get('money')).toBe(0);
  });

  it('writes no claim row when nothing is payable', async () => {
    const claims = t.app.get(REWARD_CLAIMS);
    await claims.claim(TENANT, earner, 'k1');
    expect(await claims.claim(TENANT, earner, 'k2')).toEqual({ claim: null, replay: false, amounts: {} });
  });

  it('refuses an empty retry key with 400', async () => {
    await expect(t.app.get(REWARD_CLAIMS).claim(TENANT, earner, ' ')).rejects.toMatchObject({ status: 400, code: 'referrals.rewards.key' });
  });
});

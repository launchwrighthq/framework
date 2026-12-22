import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REFERRAL_REWARDS, REWARD_CLAIMS, REWARD_FOLDER, REWARD_READER, shareOf } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { RATES, type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
let ids: string[];
beforeEach(async () => {
  t = await rewardsApp();
  ids = await insertChain(t.db, 3);
  const accrue = (sourceId: string, userId: string) =>
    t.app.get(REFERRAL_REWARDS).accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId, sourceUserId: userId, bases: [{ kind: 'money', amount: 10_000 }] });
  await accrue('p1', ids[1] as string);
  await accrue('p2', ids[2] as string);
  await t.app.get(REWARD_FOLDER).fold();
});
afterEach(async () => {
  await t.close();
});

const L1 = shareOf(10_000, RATES[0] as number);
const L2 = shareOf(10_000, RATES[1] as number);

describe('RewardReader', () => {
  it('gives the balance of each kind with its display and claimable flag', async () => {
    expect(await t.app.get(REWARD_READER).balances(TENANT, ids[0] as string)).toEqual([
      { kind: 'money', unit: 'USD', scale: 0, earned: L1 + L2, claimed: 0, cancelled: 0, held: 0, toClaim: L1 + L2, display: '15.00 USD', claimable: false, payable: 0 },
    ]);
  });

  it('gives as payable the whole units that a claim pays, without a refund that no fold has read', async () => {
    const payer = ids[1] as string;
    const service = t.app.get(REFERRAL_REWARDS);
    const play = (sourceId: string, amount: number) => service.accrue({ tenantId: TENANT, sourceKind: 'game', sourceId, sourceUserId: payer, bases: [{ kind: 'points', amount }] });
    await play('g1', 25_000);
    await play('g2', 10_000);
    await t.app.get(REWARD_FOLDER).fold();
    const points = async () => (await t.app.get(REWARD_READER).balances(TENANT, ids[0] as string)).find((b) => b.kind === 'points');
    // 10% of 35 000 thousandths is 3 500, so a claim pays 3 whole points.
    expect(await points()).toMatchObject({ toClaim: 3500, payable: 3000 });
    await service.cancelSource(TENANT, 'game', 'g2');
    expect((await points())?.payable).toBe(2000);
    expect((await t.app.get(REWARD_CLAIMS).claim(TENANT, ids[0] as string, 'k1')).amounts).toEqual({ points: 2000 });
  });

  it('gives the money value of the live rewards from each person and in all, in the reward currency', async () => {
    const [root, a] = ids as [string, string];
    const service = t.app.get(REFERRAL_REWARDS);
    const add = (sourceId: string, valueMinor: number, currency: string) =>
      service.accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId, sourceUserId: a, bases: [{ kind: 'money', amount: 10_000, valueMinor, currency }] });
    await add('usd', 7000, 'USD');
    await add('eur', 9000, 'EUR');
    await add('gone', 5000, 'USD');
    await service.cancelSource(TENANT, 'payment', 'gone');
    await service.reduceSource(TENANT, 'payment', 'usd', { refundedMinor: 2_500n, ofMinor: 10_000n });
    const reader = t.app.get(REWARD_READER);
    // Level 1 takes 10% of 7000 cents, and a quarter of it went back.
    expect((await reader.valueBySource(TENANT, root)).get(a)).toBe(525);
    expect(await reader.value(TENANT, root)).toBe(525);
  });

  it('gives the earnings of an earner from each person', async () => {
    const out = await t.app.get(REWARD_READER).bySource(TENANT, ids[0] as string);
    expect(Object.fromEntries(out)).toEqual({ [ids[1] as string]: { money: L1 }, [ids[2] as string]: { money: L2 } });
  });

  it('gives the earnings of an earner at each level', async () => {
    expect(Object.fromEntries(await t.app.get(REWARD_READER).byLevel(TENANT, ids[0] as string))).toEqual({ 1: { money: L1 }, 2: { money: L2 } });
  });

  it('lists every reward that an earner earned', async () => {
    const rows = await t.app.get(REWARD_READER).history(TENANT, ids[0] as string, { limit: 10 });
    expect(rows.map((r) => r.sourceId).sort()).toEqual(['p1', 'p2']);
  });
});

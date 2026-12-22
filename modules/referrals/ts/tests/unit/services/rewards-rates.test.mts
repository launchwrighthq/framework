import { CLOCK } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rateHistory, REFERRAL_RATES, REFERRAL_REWARDS, rewards, shareOf } from '../../../src/index.mts';
import { insertChain } from '../../../src/testing/index.mts';
import { TENANT } from '../../support/app.mts';
import { RATES, type RewardsApp, rewardsApp } from '../../support/rewards.mts';

let t: RewardsApp;
let clock: FakeClock;
beforeEach(async () => {
  clock = fakeClock('2026-12-12T09:00:00Z');
  t = await rewardsApp({ register: (app) => app.instance(CLOCK, clock) });
});
afterEach(async () => {
  await t.close();
});

const NEW_RATES = [2000, 1000, 500, 200, 100];
const HOUR = 3_600_000;

describe('RateService', () => {
  it('gives the config rates before the first change', async () => {
    expect(await t.app.get(REFERRAL_RATES).at(TENANT, clock.date())).toEqual(RATES);
  });

  it('applies a change only to rewards earned after its start', async () => {
    const ids = await insertChain(t.db, 2);
    const before = clock.date();
    await clock.advance(HOUR);
    await t.app.get(REFERRAL_RATES).set(TENANT, NEW_RATES, { actorId: 'operator-1' });
    const rewardsService = t.app.get(REFERRAL_REWARDS);
    const accrue = (sourceId: string, at: Date) =>
      rewardsService.accrue({ tenantId: TENANT, sourceKind: 'payment', sourceId, sourceUserId: ids[1] as string, bases: [{ kind: 'money', amount: 10_000 }], at });
    await accrue('old', before);
    await accrue('new', clock.date());
    const rows = new Map((await t.db.select().from(rewards)).map((r) => [r.sourceId, r.amount]));
    expect(Object.fromEntries(rows)).toEqual({ old: shareOf(10_000, RATES[0] as number), new: shareOf(10_000, NEW_RATES[0] as number) });
  });

  it('keeps each change with its time and actor in the history', async () => {
    await t.app.get(REFERRAL_RATES).set(TENANT, NEW_RATES, { actorId: 'operator-1' });
    expect((await t.app.get(REFERRAL_RATES).history(TENANT)).map((r) => ({ rates: r.rates, fromAt: r.fromAt, actorId: r.actorId }))).toEqual([
      { rates: NEW_RATES, fromAt: clock.date(), actorId: 'operator-1' },
    ]);
  });

  it('gives a level that a stored list lacks its config rate, and drops a level beyond the depth', async () => {
    const at = clock.date();
    await t.db.insert(rateHistory).values({ tenantId: TENANT, rates: [2000, 900], fromAt: at, createdAt: at });
    expect(await t.app.get(REFERRAL_RATES).at(TENANT, at)).toEqual([2000, 900, ...RATES.slice(2)]);
    await clock.advance(HOUR);
    await t.db.insert(rateHistory).values({ tenantId: TENANT, rates: [...NEW_RATES, 50], fromAt: clock.date(), createdAt: clock.date() });
    expect(await t.app.get(REFERRAL_RATES).at(TENANT, clock.date())).toEqual(NEW_RATES);
  });

  it.each([
    ['4 rates for depth 5', [1000, 500, 250, 100], 'referrals.rates.levels'],
    ['a rate above 100%', [10_001, 500, 250, 100, 50], 'referrals.rates.range'],
  ])('refuses %s with 400', async (_case, rates, code) => {
    await expect(t.app.get(REFERRAL_RATES).set(TENANT, rates, { actorId: 'operator-1' })).rejects.toMatchObject({ status: 400, code });
  });

  it('refuses rates that start in the past with 400', async () => {
    const past = new Date(clock.now() - HOUR);
    await expect(t.app.get(REFERRAL_RATES).set(TENANT, NEW_RATES, { actorId: 'operator-1', fromAt: past })).rejects.toMatchObject({ status: 400, code: 'referrals.rates.past' });
  });
});

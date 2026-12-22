// A friend signs up through an invite link and pays in the first minute, before the job of that
// minute confirms the friend. The inviter claims that reward. A lost dispute of another purchase then takes back only
// the reward of that purchase.
import { type PayoutContext, REWARD_KINDS } from '@launchwrighthq/referrals';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { type Journey, startJourney } from '../support/journey.mts';

const [RATE_BP] = (projectConfig.modules as unknown as { referrals: { network: { rates: number[] } } }).referrals.network.rates as [number];
const FIRST = 5_000;
const SECOND = 3_000;
const reward = (minor: number): number => (minor * RATE_BP) / 10_000;

interface Line {
  amount: number;
  cancelled: boolean;
  held: boolean;
}

let j: Journey;
const paid: Array<[userId: string, minor: number]> = [];
beforeAll(async () => {
  j = await startJourney();
  // Kind `money` ships without a payout writer, and a kind without one stays to claim.
  Object.assign(j.app.get(REWARD_KINDS).get('money'), {
    payout: async (p: PayoutContext) => {
      paid.push([p.userId, p.units]);
    },
  });
});
afterAll(async () => j?.app.shutdown());

describe('the reward of an inviter', () => {
  it('counts a purchase of a friend, pays a claim, and loses only the disputed purchase', async () => {
    const inviter = await j.signUp('reward-inviter');
    const { share } = await j.ask('/v1/referrals/invite', inviter.browser);
    const money = async () => {
      const { totals, history } = await j.ask('/v1/referrals/rewards', inviter.browser);
      const { earned, claimed, cancelled, held } = totals.find((t: { kind: string }) => t.kind === 'money');
      return { earned, claimed, cancelled, held, lines: history.map((l: Line) => [l.amount, l.cancelled ? 'cancelled' : l.held ? 'held' : 'live']) };
    };

    // The friend pays before the job of the first minute confirms the claim.
    const friend = await j.signUp('reward-friend', await j.visit(share.web));
    await j.buy(friend, FIRST);
    await j.confirmFriends();
    await j.relay();
    expect(await money()).toEqual({ earned: reward(FIRST), claimed: 0, cancelled: 0, held: 0, lines: [[reward(FIRST), 'live']] });

    const claimed = await j.ask('/v1/referrals/rewards/claim', inviter.browser, { json: { key: 'claim-1' } });
    expect([claimed.created, claimed.paid]).toEqual([true, { money: reward(FIRST) }]);
    expect(paid).toEqual([[inviter.userId, reward(FIRST)]]);

    await j.later(1);
    const other = await j.buy(friend, SECOND);
    await j.dispute(other, 'open');
    expect(await money()).toMatchObject({ earned: reward(FIRST) + reward(SECOND), claimed: reward(FIRST), held: reward(SECOND) });
    const refused = await j.ask('/v1/referrals/rewards/claim', inviter.browser, { json: { key: 'claim-2' } });
    expect([refused.created, refused.paid]).toEqual([false, {}]);

    await j.dispute(other, 'lost');
    expect(await money()).toEqual({
      earned: reward(FIRST) + reward(SECOND),
      claimed: reward(FIRST),
      cancelled: reward(SECOND),
      held: 0,
      lines: [
        [reward(SECOND), 'cancelled'],
        [reward(FIRST), 'live'],
      ],
    });
  });
});

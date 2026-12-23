// The rows of an app that updates: a share, a reward and two payments with a partial refund, as the
// tables hold them right after the migration. The new columns have their defaults, and no row says
// what the refund took. The ledger job and the recovery job then take the refunded part back once.
import { sql } from '@launchwrighthq/db';
import { LEDGER_TASK } from '@launchwrighthq/partners';
import { INTERVALS } from '@launchwrighthq/queue';
import { RECOVER_TASK, REWARD_FOLDER } from '@launchwrighthq/referrals';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { type Journey, type Person, type Sale, startJourney } from '../support/journey.mts';

const [INVITER_BP] = (projectConfig.modules as unknown as { referrals: { network: { rates: number[] } } }).referrals.network.rates as [number];
const SHARE_BP = 2_000;
const PRICE = 10_000;
const REFUNDED = 2_500;
const part = (minor: number, bp: number): number => (minor * bp) / 10_000;

let j: Journey;
let partner: Person;
let inviter: Person;
let sales: { shared: Sale; rewarded: Sale };

/** Puts the rows back to what the migration makes of old ones. */
async function asMigrated(): Promise<void> {
  const { db } = j;
  for (const statement of [
    sql`delete from partners_ledger where kind = 'refund'`,
    sql`update partners_ledger set base_minor = null, base_currency = null, base_kind = null, rate = null, rate_day = null, rate_source = null`,
    sql`update payments_payments set fee = null, refund_log = '[]'::jsonb, dispute = null`,
    sql`delete from referrals_source_reversals`,
    sql`update referrals_rewards set reduced_amount = 0, held_at = null, refold_at = null, counted_reduced = 0, counted_held = 0`,
    sql`update referrals_reward_totals set cancelled = 0, held = 0`,
    sql`update referrals_claims set recover_from = null`,
  ]) {
    await db.execute(statement);
  }
  await j.later(1 / 24);
}

beforeAll(async () => {
  j = await startJourney();
  partner = await j.openPartner(await j.signUp('old-owner'), 'old-rows', { model: 'share', shareBp: SHARE_BP, payoutDays: 7, currency: 'USD' });
  const { url } = await j.partnerLink(partner, 'Video');
  const reader = await j.signUp('old-reader', await j.visit(url));
  inviter = await j.signUp('old-inviter');
  const { share } = await j.ask('/v1/referrals/invite', inviter.browser);
  const friend = await j.signUp('old-friend', await j.visit(share.web));
  await j.confirmFriends();
  sales = { shared: await j.buy(reader, PRICE), rewarded: await j.buy(friend, PRICE) };
  await j.refund(sales.shared, REFUNDED);
  await j.refund(sales.rewarded, REFUNDED);
  await asMigrated();
});
afterAll(async () => j?.app.shutdown());

const balance = async (): Promise<number[]> => {
  const { balance: b } = await j.partner('/settlements?range=all', partner);
  return [b.pendingMinor, b.availableMinor];
};

const reward = async (): Promise<{ earned: number; cancelled: number }> => {
  const { totals } = await j.ask('/v1/referrals/rewards', inviter.browser);
  const { earned, cancelled } = totals.find((t: { kind: string }) => t.kind === 'money');
  return { earned, cancelled };
};

async function run(task: string): Promise<void> {
  const outcome = await j.app.get(INTERVALS).run(task);
  if (outcome !== 'ran') throw new Error(`the task ${task} ended as ${outcome}`);
  await j.app.get(REWARD_FOLDER).fold();
  // The answers of the partner console live in a cache that the jobs do not clear for a run without a line.
  await j.later(1 / 24);
}

describe('the rows from before the migration', () => {
  it('lose the refunded part of a share once, and a later refund counts from there', async () => {
    const share = part(PRICE, SHARE_BP);
    const back = part(REFUNDED, SHARE_BP);
    expect(await balance()).toEqual([share, 0]);
    await run(LEDGER_TASK);
    expect(await balance()).toEqual([share, -back]);
    await run(LEDGER_TASK);
    expect(await balance()).toEqual([share, -back]);

    await j.refund(sales.shared, REFUNDED);
    expect(await balance()).toEqual([share, -2 * back]);
  });

  it('lose the refunded part of a reward once, and a lost dispute takes the rest', async () => {
    const earned = part(PRICE, INVITER_BP);
    expect(await reward()).toEqual({ earned, cancelled: 0 });
    await run(RECOVER_TASK);
    expect(await reward()).toEqual({ earned, cancelled: part(REFUNDED, INVITER_BP) });
    await run(RECOVER_TASK);
    expect(await reward()).toEqual({ earned, cancelled: part(REFUNDED, INVITER_BP) });

    await j.dispute(sales.rewarded, 'lost');
    expect(await reward()).toEqual({ earned, cancelled: earned });
  });
});

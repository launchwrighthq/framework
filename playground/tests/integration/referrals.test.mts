// The referrals module on the booted playground: an inviter chain from the testing kit, the product
// reward kind `credits` with its payout writer, the app routes and the console claims page.
import { randomUUID } from 'node:crypto';
import { asTenant, DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { REFERRAL_REWARDS, REWARD_FOLDER } from '@launchwrighthq/referrals';
import type { ClaimRewardsAnswer, ReferralTree } from '@launchwrighthq/referrals/client';
import { insertChain, insertClaim } from '@launchwrighthq/referrals/testing';
import { creditGrants } from '@playground/db/schema/credits';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CREDIT_SCALE } from '../../apps/api/src/domain/referrals/rewards.mts';
import projectConfig from '../../launchwright.config.ts';
import { type Booted, bootPlayground, request, signedIn } from '../support/playground.mts';

const CSRF = 'c'.repeat(32);
const { rates } = (projectConfig.modules as unknown as { referrals: { network: { rates: number[] } } }).referrals.network;
const [RATE_1, RATE_2] = rates as [number, number];

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground();
});
afterAll(async () => booted?.app.shutdown());

const post = (path: string, cookie: string, body: unknown): Promise<Response> =>
  request(booted.hono, path, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', cookie: `${cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF },
  });

/** Signs in an inviter and an inviter of that inviter, and seeds the claims of a buyer under them. */
async function seededChain(): Promise<{ top: { userId: string; cookie: string }; inviter: { userId: string; cookie: string }; buyer: string }> {
  const top = await signedIn(booted.app, []);
  const inviter = await signedIn(booted.app, []);
  const buyer = randomUUID();
  await insertClaim(booted.app.get(DB), { inviterId: top.userId, inviteeId: inviter.userId, state: 'confirmed' });
  await insertClaim(booted.app.get(DB), { inviterId: inviter.userId, inviteeId: buyer, state: 'confirmed' });
  return { top, inviter, buyer };
}

/** A credit pack of `credits` bought by `buyer`, in the stored unit of kind `credits`. */
const buyPack = (buyer: string, credits: number) =>
  booted.app.get(REFERRAL_REWARDS).accrue({
    tenantId: DEFAULT_TENANT_ID,
    sourceKind: 'credit_pack',
    sourceId: randomUUID(),
    sourceUserId: buyer,
    bases: [{ kind: 'credits', amount: credits * 10 ** CREDIT_SCALE }],
  });

describe('the referrals module of the playground', () => {
  it('pays the two levels of the config from a product share source and stops at depth 2', async () => {
    const chain = await insertChain(booted.app.get(DB), 4);
    const rows = await buyPack(chain[3] as string, 100);
    const base = 100 * 10 ** CREDIT_SCALE;
    expect(rows.map((r) => [r.earnerId, r.depth, r.kind, r.amount])).toEqual([
      [chain[2], 1, 'credits', (base * RATE_1) / 10_000],
      [chain[1], 2, 'credits', (base * RATE_2) / 10_000],
    ]);
  });

  it('claims the folded credits once through the payout writer of the product kind', async () => {
    const { inviter, buyer } = await seededChain();
    await buyPack(buyer, 100);
    await booted.app.get(REWARD_FOLDER).fold();
    const key = randomUUID();
    const first = await post('/v1/referrals/rewards/claim', inviter.cookie, { key });
    const again = await post('/v1/referrals/rewards/claim', inviter.cookie, { key });
    const paid = (100 * 10 ** CREDIT_SCALE * RATE_1) / 10_000;
    expect([first.status, ((await first.json()) as ClaimRewardsAnswer).paid, ((await again.json()) as ClaimRewardsAnswer).created]).toEqual([200, { credits: paid }, false]);
    const grants = await asTenant(DEFAULT_TENANT_ID, () => booted.app.get(DB).select().from(creditGrants).where(eq(creditGrants.userId, inviter.userId)));
    expect(grants.map((g) => g.credits)).toEqual([paid / 10 ** CREDIT_SCALE]);
  });

  it('answers the tree of the top inviter with the rate of each level', async () => {
    const { top } = await seededChain();
    const res = await request(booted.hono, '/v1/referrals/tree', { headers: { cookie: top.cookie } });
    const tree = (await res.json()) as ReferralTree;
    expect(tree.levels.map((l) => [l.depth, l.rate, l.people])).toEqual([
      [1, RATE_1, 1],
      [2, RATE_2, 1],
    ]);
  });

  it('lists the claims of an invitee on the console claims page to a reader', async () => {
    const { inviter } = await seededChain();
    const operator = await signedIn(booted.app, ['console.enter', 'referrals.read']);
    const res = await request(booted.hono, `/v1/console/referrals/claims?q=${inviter.userId}`, { headers: { cookie: operator.cookie } });
    const body = (await res.json()) as { rows: Array<{ inviterId: string }> };
    expect([res.status, body.rows.filter((c) => c.inviterId === inviter.userId).length]).toEqual([200, 1]);
  });
});

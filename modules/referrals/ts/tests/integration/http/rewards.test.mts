import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { parseClaimRewards, parseRewards } from '../../../src/client/index.mts';
import { insertClaim } from '../../../src/testing/index.mts';
import { moneyRewardKind, NamedRegistry, REWARD_KINDS, type RewardKind, rewards, rewardTotals } from '../../../src/index.mts';
import { routesApp, routesDb, TENANT } from '../../support/routes.mts';

const { url } = await routesDb();

/** A kind with a payout writer that records each payout: whole coins, stored in thousandths. */
function coins(paid: Array<{ userId: string; units: number }>): RewardKind {
  return { name: 'coins', unit: 'coin', scale: 3, display: (a) => `${a / 1000} coins`, payout: async (ctx) => void paid.push({ userId: ctx.userId, units: ctx.units }) };
}

function withCoins(paid: Array<{ userId: string; units: number }>): (app: App) => void {
  return (app) => app.instance(REWARD_KINDS, new NamedRegistry<RewardKind>('reward_kind').register(moneyRewardKind('USD')).register(coins(paid)));
}

/** A folded total of `kind` for `userId`. */
async function insertTotal(db: Db, userId: string, kind: string, earned: number): Promise<void> {
  await db.insert(rewardTotals).values({ tenantId: TENANT, userId, kind, earned });
}

async function insertLine(db: Db, earnerId: string, sourceUserId: string, createdAt: Date): Promise<string> {
  const [row] = await db
    .insert(rewards)
    .values({ tenantId: TENANT, earnerId, sourceUserId, depth: 1, sourceKind: 'payment', sourceId: randomUUID(), kind: 'money', amount: 10, valueMinor: 10, currency: 'USD', baseAmount: 100, createdAt })
    .returning({ id: rewards.id });
  return row?.id ?? '';
}

describe('GET /v1/referrals/rewards', () => {
  it('answers the totals of each registered kind and the reward lines newest first', async () => {
    const t = await routesApp(url, { register: withCoins([]) });
    const me = await t.signUp('earner');
    const friend = await insertClaim(t.db, { inviterId: me.userId, state: 'confirmed' });
    await insertTotal(t.db, me.userId, 'coins', 2500);
    const older = await insertLine(t.db, me.userId, friend.inviteeId, new Date('2026-12-01T10:00:00Z'));
    const newer = await insertLine(t.db, me.userId, friend.inviteeId, new Date('2026-12-02T10:00:00Z'));
    const body = parseRewards(await (await t.request('/v1/referrals/rewards', { token: me.token })).json());
    expect([body.totals, body.history.map((h) => [h.id, h.personId]), body.cursor]).toEqual([
      [{ kind: 'coins', unit: 'coin', scale: 3, earned: 2500, claimed: 0, cancelled: 0, held: 0, toClaim: 2500, display: '2.5 coins', claimable: true, payable: 2000 }],
      [
        [newer, friend.id],
        [older, friend.id],
      ],
      null,
    ]);
  });

  it('names the person of a line, and gives one money value of all live rewards', async () => {
    const t = await routesApp(url);
    const me = await t.signUp('valued');
    const friend = await t.signUp('named-friend', { name: 'Friend' });
    await insertClaim(t.db, { inviterId: me.userId, inviteeId: friend.userId, state: 'confirmed' });
    await insertLine(t.db, me.userId, friend.userId, new Date('2026-12-01T10:00:00Z'));
    await insertLine(t.db, me.userId, randomUUID(), new Date('2026-12-02T10:00:00Z'));
    const body = parseRewards(await (await t.request('/v1/referrals/rewards', { token: me.token })).json());
    expect([body.valueMinor, body.currency, body.history.map((h) => h.name)]).toEqual([20, 'USD', [null, 'Friend']]);
  });

  it('shows what a part refund left of a line and that a dispute holds it', async () => {
    const t = await routesApp(url);
    const me = await t.signUp('reduced');
    const id = await insertLine(t.db, me.userId, randomUUID(), new Date('2026-12-01T10:00:00Z'));
    await t.db.update(rewards).set({ reducedAmount: 3, heldAt: new Date('2026-12-02T10:00:00Z') }).where(eq(rewards.id, id));
    const body = parseRewards(await (await t.request('/v1/referrals/rewards', { token: me.token })).json());
    expect(body.history).toEqual([expect.objectContaining({ id, amount: 7, valueMinor: 7, cancelled: false, held: true })]);
  });

  it('pages 21 lines in pages of 20 through the cursor', async () => {
    const t = await routesApp(url);
    const me = await t.signUp('pages');
    const source = randomUUID();
    const ids: string[] = [];
    for (let i = 0; i < 21; i += 1) ids.push(await insertLine(t.db, me.userId, source, new Date(Date.UTC(2026, 11, 1, 0, i))));
    const first = parseRewards(await (await t.request('/v1/referrals/rewards', { token: me.token })).json());
    const second = parseRewards(await (await t.request(`/v1/referrals/rewards?cursor=${first.cursor ?? ''}`, { token: me.token })).json());
    expect([...first.history, ...second.history].map((h) => h.id)).toEqual([...ids].reverse());
  });
});

describe('POST /v1/referrals/rewards/claim', () => {
  it('pays the whole units through the payout writer and answers the totals after it', async () => {
    const paid: Array<{ userId: string; units: number }> = [];
    const t = await routesApp(url, { register: withCoins(paid) });
    const me = await t.signUp('claimer');
    await insertTotal(t.db, me.userId, 'coins', 2500);
    const body = parseClaimRewards(await (await t.request('/v1/referrals/rewards/claim', { method: 'POST', token: me.token, json: { key: 'k-1' } })).json());
    expect([body.created, body.paid, body.totals.map((x) => [x.kind, x.toClaim]), paid]).toEqual([true, { coins: 2000 }, [['coins', 500]], [{ userId: me.userId, units: 2 }]]);
  });

  it('answers the first claim and pays nothing for a retried key', async () => {
    const paid: Array<{ userId: string; units: number }> = [];
    const t = await routesApp(url, { register: withCoins(paid) });
    const me = await t.signUp('retry');
    await insertTotal(t.db, me.userId, 'coins', 3000);
    await t.request('/v1/referrals/rewards/claim', { method: 'POST', token: me.token, json: { key: 'same' } });
    const again = parseClaimRewards(await (await t.request('/v1/referrals/rewards/claim', { method: 'POST', token: me.token, json: { key: 'same' } })).json());
    expect([again.created, again.paid, paid.length]).toEqual([false, { coins: 3000 }, 1]);
  });

  it('refuses a claim without a key with 400', async () => {
    const t = await routesApp(url);
    const me = await t.signUp('nokey');
    expect((await t.request('/v1/referrals/rewards/claim', { method: 'POST', token: me.token, json: {} })).status).toBe(400);
  });

  it('refuses the 11th claim of one minute with 429 under the ratelimit module', async () => {
    // `referrals.claim` allows 10 claims a minute per user.
    const t = await routesApp(url, { ratelimit: true });
    const me = await t.signUp('hasty');
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await t.request('/v1/referrals/rewards/claim', { method: 'POST', token: me.token, json: { key: `k-${i}` } })).status);
    expect(statuses).toEqual([...Array<number>(10).fill(200), 429]);
  });
});

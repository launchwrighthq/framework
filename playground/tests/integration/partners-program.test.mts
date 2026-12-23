// The partner program on the booted playground: a visit through a partner link, a sign-up, a
// payment through the outbox, the goal that the payment meets, the CPA line that the goal earns,
// and a payout request that an operator approves through the request queue.
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { facts, ledger, PARTNER_GOALS, PARTNER_PAYOUTS, PARTNER_TRACKING_LINKS, PARTNERS, payouts } from '@launchwrighthq/partners';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GOAL_PRICE_MINOR, arrive, join, seedTerms, settle } from '../support/partners-seed.mts';
import { type Booted, bootPlayground, request, signedIn, SYSTEM } from '../support/playground.mts';

const CSRF = 'q'.repeat(32);
/** A transaction hash of the shape of the USDT TRC-20 rail of the seed wallet. */
const TX_HASH = 'ab'.repeat(32);

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground();
});
afterAll(async () => booted?.app.shutdown());

const kindsOf = async (partnerId: string): Promise<string[]> =>
  (await booted.app.get(DB).select({ kind: facts.kind }).from(facts).where(eq(facts.partnerId, partnerId))).map((r) => r.kind);

describe('the partner program of the playground', () => {
  it('pays a partner for a goal of a user who came through its link', async () => {
    const app = booted.app;
    const owner = await signedIn(app, []);
    const partner = await app.get(PARTNERS).create({ tenantId: DEFAULT_TENANT_ID, ownerId: owner.userId, slug: 'program-p1', name: 'Program' }, SYSTEM);
    const actor = { userId: owner.userId, tenantId: DEFAULT_TENANT_ID, via: 'session' as const };
    await app.get(PARTNER_GOALS).create(partner, { name: 'First payment', condition: { kind: 'paid' } }, actor);
    await seedTerms(app, partner);
    const link = await app.get(PARTNER_TRACKING_LINKS).create(partner, { name: 'Video' }, actor);

    const userId = await join(app, await arrive(app, `https://playground.test/?ref=${link.token}&c=ad-7`), 'Reader');
    await settle(app, userId);

    expect((await kindsOf(partner.id)).sort()).toEqual(['goal.1', 'link.clicked', 'user.paid', 'user.paid_first', 'user.registered']);
    const lines = await app.get(DB).select().from(ledger).where(eq(ledger.partnerId, partner.id));
    expect(lines.map((l) => [l.kind, l.amountMinor, l.goalNumber, l.userId])).toEqual([['cpa', GOAL_PRICE_MINOR, 1, userId]]);

    const payout = await app.get(PARTNER_PAYOUTS).request(partner, actor);
    expect(payout.amountMinor).toBe(GOAL_PRICE_MINOR);
    const operator = await signedIn(app, ['console.enter', 'approvals.read', 'approvals.review', 'partners.read', 'partners.settlement']);
    const headers = { cookie: `${operator.cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF, 'content-type': 'application/json' };
    const queue = await request(booted.hono, '/v1/console/partner-requests?state=pending', { headers });
    expect(queue.status, await queue.clone().text()).toBe(200);
    const listed = ((await queue.json()) as { rows: Array<{ id: string; kind: string }> }).rows;
    expect(listed.filter((r) => r.id === payout.requestId).map((r) => r.kind)).toEqual(['partners.payout']);

    const approved = await request(booted.hono, `/v1/console/partner-requests/${payout.requestId}/approve`, { method: 'POST', headers, body: JSON.stringify({ txHash: TX_HASH }) });
    expect(approved.status, await approved.clone().text()).toBe(200);
    const [paid] = await app.get(DB).select().from(payouts).where(and(eq(payouts.partnerId, partner.id), eq(payouts.id, payout.id)));
    expect([paid?.state, paid?.txHash]).toEqual(['paid', TX_HASH]);
    const after = await app.get(DB).select({ kind: ledger.kind, amountMinor: ledger.amountMinor }).from(ledger).where(eq(ledger.partnerId, partner.id)).orderBy(asc(ledger.createdAt));
    expect(after).toEqual([
      { kind: 'cpa', amountMinor: GOAL_PRICE_MINOR },
      { kind: 'settlement', amountMinor: -GOAL_PRICE_MINOR },
    ]);
  });
});

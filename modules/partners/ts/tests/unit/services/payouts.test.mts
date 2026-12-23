// PayoutService on the queue of `approvals`: a request takes the whole available balance with a
// settlement line and a `partners.payout` request, an approval records the hash, a rejection gives
// the amount back, a partner cannot withdraw, and each step is safe to run twice.
import { AUDIT } from '@launchwrighthq/audit';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNERS, type PartnerRow } from '../../../src/index.mts';
import { ledger, payouts } from '../../../src/schema.mts';
import { balanceOf } from '../../../src/services/ledger-read.mts';
import { PAYOUT_KIND } from '../../../src/services/payouts.mts';
import { TENANT } from '../../support/app.mts';
import { eventsOf, type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';

const TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const TRON_TX = '4a1df4e9c4e4bd3e3a3c4ab2a7b4fe0b8d9e7c5f1a3b2c4d6e8f0a1b2c3d4e5f';

let t: MoneyApp;
let partner: PartnerRow;
let owner: string;
let reviewer: string;

const op = operatorActor('operator-1');
const member = () => operatorActor(owner);
const fresh = async (): Promise<PartnerRow> => (await t.app.get(PARTNERS).get(TENANT, partner.id)) as PartnerRow;
const lineKinds = async () => (await t.db.select().from(ledger).where(eq(ledger.partnerId, partner.id))).map((r) => [r.kind, r.amountMinor]);

/** Earns `minor` through a goal price with no hold, so it is available at once. */
async function earn(minor: number, goal = 1): Promise<void> {
  const { terms, ledger: l } = services(t);
  const buyer = (await t.signUp(`buyer-${goal}`)).userId;
  await t.claim(owner, buyer);
  await terms.set(await fresh(), { model: 'cpa', cpaHoldDays: 0, goalPrices: { [String(goal)]: minor } }, op);
  await l.earnGoal({ tenantId: TENANT, partnerId: partner.id, goalNumber: goal, userId: buyer, at: t.clock.date() });
}

beforeEach(async () => {
  t = await moneyApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  reviewer = (await t.signUp('reviewer')).userId;
  await t.grant(reviewer, ['approvals.read', 'approvals.review', 'partners.settlement']);
  await services(t).terms.set(partner, { rail: 'usdt_trc20', address: TRON, minRequestMinor: 1_000 }, op);
});

afterEach(async () => {
  await t.close();
});

describe('PayoutService.request', () => {
  it('takes the whole available balance into a settlement line and an open request', async () => {
    await earn(7_500);
    const p = await services(t).payouts.request(await fresh(), member());
    expect(p).toMatchObject({ amountMinor: 7_500, currency: 'USD', rail: 'usdt_trc20', address: TRON, state: 'pending' });
    const req = await t.queue.get(operatorActor(reviewer), p.requestId ?? '');
    expect(req).toMatchObject({ kind: PAYOUT_KIND, state: 'pending', orgId: partner.id, subject: partner.id, requestedBy: owner });
    expect(await lineKinds()).toEqual([
      ['cpa', 7_500],
      ['settlement', -7_500],
    ]);
    expect((await balanceOf(t.db, partner.id, t.clock.date())).availableMinor).toBe(0);
  });

  it('refuses a second request while one is open', async () => {
    await earn(7_500);
    await services(t).payouts.request(await fresh(), member());
    await earn(2_000, 2);
    await expect(services(t).payouts.request(await fresh(), member())).rejects.toMatchObject({ status: 409, code: 'partners.payout.open' });
    expect(await t.db.select().from(payouts)).toHaveLength(1);
  });

  it('refuses a balance below the minimum, a missing wallet and a changed balance', async () => {
    const { payouts: s, terms } = services(t);
    await earn(900);
    await expect(s.request(await fresh(), member())).rejects.toMatchObject({ code: 'partners.payout.minimum', context: { availableMinor: 900, minimumMinor: 1_000 } });
    await earn(600, 2);
    await expect(s.request(await fresh(), member(), { expectedMinor: 900 })).rejects.toMatchObject({ code: 'partners.payout.balance_changed', context: { availableMinor: 1_500 } });
    await terms.set(await fresh(), { rail: null, address: null }, op);
    await expect(s.request(await fresh(), member())).rejects.toMatchObject({ code: 'partners.payout.no_wallet' });
    expect(await lineKinds()).toEqual([
      ['cpa', 900],
      ['cpa', 600],
    ]);
  });
});

describe('the available balance of a request', () => {
  it('leaves out a payment with an open dispute, and takes it when the dispute is won', async () => {
    const { terms, ledger: l, payouts: s } = services(t);
    const buyer = (await t.signUp('buyer')).userId;
    await t.claim(owner, buyer);
    await terms.set(await fresh(), { model: 'share', shareBp: 5_000, payoutDays: 7 }, op);
    const pay = (paymentId: string, priceMinor: bigint) => l.earnShare({ tenantId: TENANT, paymentId, userId: buyer, priceMinor, feeMinor: null, currency: 'USD', settledAt: t.clock.date() });
    await pay('p1', 10_000n);
    await pay('p2', 6_000n);
    t.clock.set(new Date(t.clock.now() + 8 * 86_400_000).toISOString());
    const dispute = { tenantId: TENANT, paymentId: 'p1', disputeRef: 'dp-1', userId: buyer, at: t.clock.date() };
    await l.dispute({ ...dispute, state: 'open' });
    expect(await balanceOf(t.db, partner.id, t.clock.date())).toEqual({ availableMinor: 3_000, pendingMinor: 5_000, nextUnlockAt: null });
    expect((await s.request(await fresh(), member())).amountMinor).toBe(3_000);
    await l.dispute({ ...dispute, state: 'won' });
    expect(await balanceOf(t.db, partner.id, t.clock.date())).toEqual({ availableMinor: 5_000, pendingMinor: 0, nextUnlockAt: null });
  });
});

describe('partners.payout_decided', () => {
  it('leaves with a paid and with a rejected payout', async () => {
    await earn(5_000);
    const first = await services(t).payouts.request(await fresh(), member());
    expect(await eventsOf(t.db, 'partners.payout_decided')).toEqual([]);
    await t.queue.review(first.requestId ?? '', 'reject', operatorActor(reviewer), 'wrong wallet');
    const second = await services(t).payouts.request(await fresh(), member());
    await t.queue.review(second.requestId ?? '', 'approve', operatorActor(reviewer), 'sent', { input: { txHash: TRON_TX } });
    const common = { partnerId: partner.id, tenantId: TENANT, amountMinor: 5_000, currency: 'USD', rail: 'usdt_trc20', actorId: reviewer };
    expect(await eventsOf(t.db, 'partners.payout_decided')).toEqual([
      { ...common, payoutId: first.id, state: 'rejected', txHash: null },
      { ...common, payoutId: second.id, state: 'paid', txHash: TRON_TX },
    ]);
  });
});

describe('the partners.payout kind', () => {
  it('records the transaction hash on approval, once', async () => {
    await earn(5_000);
    const p = await services(t).payouts.request(await fresh(), member());
    const id = p.requestId ?? '';
    await expect(t.queue.review(id, 'approve', operatorActor(reviewer))).rejects.toMatchObject({ code: 'approvals.apply.failed' });
    await expect(t.queue.review(id, 'approve', operatorActor(reviewer), undefined, { input: { txHash: '0x12' } })).rejects.toMatchObject({ code: 'approvals.apply.failed' });
    const done = await t.queue.review(id, 'approve', operatorActor(reviewer), 'sent', { input: { txHash: TRON_TX, note: 'batch 7' } });
    expect(done.state).toBe('approved');
    await expect(t.queue.review(id, 'approve', operatorActor(reviewer), undefined, { input: { txHash: TRON_TX } })).rejects.toMatchObject({ code: 'approvals.transition.conflict' });
    const [row] = await t.db.select().from(payouts).where(eq(payouts.id, p.id));
    expect(row).toMatchObject({ state: 'paid', txHash: TRON_TX, note: 'batch 7', decidedBy: reviewer });
    expect(await lineKinds()).toEqual([
      ['cpa', 5_000],
      ['settlement', -5_000],
    ]);
    const audit = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.payout.pay', limit: 5 });
    expect(audit.rows[0]).toMatchObject({ actorId: reviewer, after: { state: 'paid', txHash: TRON_TX } });
  });

  it('gives the amount back on rejection, once, and opens the way for a new request', async () => {
    await earn(5_000);
    const p = await services(t).payouts.request(await fresh(), member());
    const id = p.requestId ?? '';
    await t.queue.review(id, 'reject', operatorActor(reviewer), 'wrong wallet');
    await expect(t.queue.review(id, 'reject', operatorActor(reviewer), 'again')).rejects.toMatchObject({ code: 'approvals.transition.conflict' });
    expect(await lineKinds()).toEqual([
      ['cpa', 5_000],
      ['settlement', -5_000],
      ['settlement_return', 5_000],
    ]);
    const [row] = await t.db.select().from(payouts).where(eq(payouts.id, p.id));
    expect(row).toMatchObject({ state: 'rejected', reason: 'wrong wallet' });
    const next = await services(t).payouts.request(await fresh(), member());
    expect(next.amountMinor).toBe(5_000);
  });

  it('cannot be withdrawn by the partner', async () => {
    await earn(5_000);
    const p = await services(t).payouts.request(await fresh(), member());
    await expect(t.queue.withdraw(p.requestId ?? '', member(), { org: partner.id })).rejects.toMatchObject({ code: 'approvals.withdraw.unsupported' });
  });

  it('refuses a transaction hash that another payout recorded', async () => {
    await earn(5_000);
    const first = await services(t).payouts.request(await fresh(), member());
    await t.queue.review(first.requestId ?? '', 'approve', operatorActor(reviewer), undefined, { input: { txHash: TRON_TX } });
    await earn(3_000, 2);
    const second = await services(t).payouts.request(await fresh(), member());
    const failed = await t.queue.review(second.requestId ?? '', 'approve', operatorActor(reviewer), undefined, { input: { txHash: TRON_TX } }).catch((e: unknown) => e);
    expect(failed).toMatchObject({ code: 'approvals.apply.failed', cause: { code: 'partners.payout.tx_used' } });
    expect((await t.queue.get(operatorActor(reviewer), second.requestId ?? ''))?.state).toBe('pending');
  });

  it('gives the payout and the balance it leaves as the review detail', async () => {
    await earn(5_000);
    const p = await services(t).payouts.request(await fresh(), member());
    const req = await t.queue.get(operatorActor(reviewer), p.requestId ?? '');
    expect(await t.queue.load(req!)).toMatchObject({ payout: { id: p.id, amountMinor: 5_000 }, balanceMinor: 0 });
  });
});

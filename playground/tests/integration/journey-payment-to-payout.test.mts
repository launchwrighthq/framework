// A reader comes through a partner link and pays in euros. The partner has US dollar terms, so its
// share counts from the euro amount without the provider fee, at the rate of the day of the payment.
// The balance follows a partial refund, the payout days, the request and the approval.
import { CLOCK } from '@launchwrighthq/kernel';
import { ledger } from '@launchwrighthq/partners';
import { type FakeFxSource, FX, FX_SOURCES } from '@launchwrighthq/payments';
import { asc } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Journey, type Person, startJourney } from '../support/journey.mts';
import { SEED_WALLET } from '../support/partners-seed.mts';

/** 0.80 EUR per USD, so 1 EUR is 1.25 USD. */
const EUR_PER_USD = '0.80';
const EUR_IN_USD = 1.25;
const PRICE = 10_000;
const FEE = 600;
const REFUNDED = 2_000;
const SHARE = 0.2;
const PAYOUT_DAYS = 7;
const TX_HASH = 'cd'.repeat(32);

/** The share of the net amount in USD cents, and what stays of it after the refund. */
const EARNED = (PRICE - FEE) * EUR_IN_USD * SHARE;
const LEFT = (EARNED * (PRICE - REFUNDED)) / PRICE;

let j: Journey;
beforeAll(async () => {
  j = await startJourney();
  const day = j.app.get(CLOCK).date().toISOString().slice(0, 10);
  (j.app.get(FX_SOURCES).driver('fake') as FakeFxSource).set('EUR', EUR_PER_USD, day);
  await j.app.get(FX).backfill(['EUR'], day, day);
});
afterAll(async () => j?.app.shutdown());

const balance = async (who: Person): Promise<number[]> => {
  const { balance: b, withdrawn } = await j.partner('/settlements?range=all', who);
  return [b.pendingMinor, b.availableMinor, withdrawn.minor];
};

describe('a euro payment to a partner with US dollar terms', () => {
  it('goes from the public link to a paid payout with the right balance at each step', async () => {
    const owner = await j.signUp('payout-owner');
    let session = await j.openPartner(owner, 'payout', { model: 'share', shareBp: SHARE * 10_000, payoutDays: PAYOUT_DAYS, minRequestMinor: 1_000, currency: 'USD' });
    const op = await j.operator('partners.settlement');
    await j.ask('/v1/console/partners/payout/wallet', op.browser, { method: 'PUT', json: { rail: 'usdt_trc20', address: SEED_WALLET } });
    const { url } = await j.partnerLink(session, 'Video');
    const reader = await j.signUp('payout-reader', await j.visit(url));

    const sale = await j.buy(reader, PRICE, 'EUR', FEE);
    expect(await balance(session)).toEqual([EARNED, 0, 0]);

    await j.refund(sale, REFUNDED);
    // A refund line counts at once, and its share waits for the payout days.
    expect(await balance(session)).toEqual([EARNED, LEFT - EARNED, 0]);
    expect((await j.send('/v1/partner-console/settlements', session.browser, { json: {} })).status).toBe(409);

    await j.later(PAYOUT_DAYS + 1);
    // Both sessions of the owner ended in these days, so the owner signs in again.
    session = await j.enterPartner(await j.signUp('payout-owner'));
    expect(await balance(session)).toEqual([0, LEFT, 0]);

    const request = await j.partner('/settlements', session, { json: { expectedMinor: LEFT } });
    expect([request.amountMinor, request.currency, request.state, request.address]).toEqual([LEFT, 'USD', 'pending', SEED_WALLET]);
    expect(await balance(session)).toEqual([0, 0, 0]);

    const reviewer = await j.operator('approvals.read', 'approvals.review', 'partners.read', 'partners.settlement');
    await j.ask(`/v1/console/partner-requests/${request.requestId}/approve`, reviewer.browser, { json: { txHash: TX_HASH } });
    expect(await balance(session)).toEqual([0, 0, LEFT]);
    const lines = await j.db.select({ kind: ledger.kind, amount: ledger.amountMinor, base: ledger.baseMinor, currency: ledger.baseCurrency, from: ledger.baseKind }).from(ledger).orderBy(asc(ledger.createdAt));
    expect(lines).toEqual([
      { kind: 'share', amount: EARNED, base: BigInt(PRICE - FEE), currency: 'EUR', from: 'net' },
      { kind: 'refund', amount: LEFT - EARNED, base: BigInt((PRICE - FEE) * (REFUNDED / PRICE)), currency: 'EUR', from: 'net' },
      { kind: 'settlement', amount: -LEFT, base: null, currency: null, from: null },
    ]);
  });
});

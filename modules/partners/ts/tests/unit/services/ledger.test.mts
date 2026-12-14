// LedgerService on PGlite: each earning uses the terms in force at its fact, a line waits for its
// hold, a refund takes the share back at once, a replay writes nothing, and the balances are the
// sums of the lines.
import { seededRandom } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/index.mts';
import { ledger } from '../../../src/schema.mts';
import { payable, shareOf, type SharePayment } from '../../../src/services/ledger.mts';
import { balanceOf, earningsOf } from '../../../src/services/ledger-read.mts';
import { TENANT } from '../../support/app.mts';
import { type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';

const DAY = 86_400_000;
const op = operatorActor('operator-1');

let t: MoneyApp;
let partner: PartnerRow;
let buyer: string;
let seq = 0;

const payment = (overrides: Partial<SharePayment> = {}): SharePayment => {
  seq += 1;
  return { tenantId: TENANT, paymentId: `pay-${seq}`, userId: buyer, netMinor: 10_000, currency: 'USD', settledAt: t.clock.date(), ...overrides };
};

const lines = () => t.db.select().from(ledger).where(eq(ledger.partnerId, partner.id));

beforeEach(async () => {
  t = await moneyApp();
  const owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  buyer = (await t.signUp('buyer')).userId;
  await t.claim(owner, buyer);
});

afterEach(async () => {
  await t.close();
});

describe('LedgerService.earnShare', () => {
  it('pays the share of the terms in force when the payment settled', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_000, payoutDays: 10 }, op);
    const early = payment();
    await t.clock.advance(DAY);
    await terms.set(partner, { shareBp: 5_000 }, op);
    const late = payment();
    const a = await l.earnShare(early);
    const b = await l.earnShare(late);
    expect([a?.amountMinor, b?.amountMinor]).toEqual([2_000, 5_000]);
    expect(a?.availableAt).toEqual(new Date(early.settledAt.getTime() + 10 * DAY));
  });

  it('writes nothing before the first terms, under another model or for a user of no partner', async () => {
    const { terms, ledger: l } = services(t);
    const before = payment();
    await t.clock.advance(1_000);
    await terms.set(partner, { model: 'cpa', goalPrices: { '1': 500 } }, op);
    const stranger = (await t.signUp('stranger')).userId;
    expect(await l.earnShare(before)).toBeNull();
    expect(await l.earnShare(payment())).toBeNull();
    await terms.set(partner, { model: 'share', shareBp: 1_000 }, op);
    expect(await l.earnShare(payment({ userId: stranger }))).toBeNull();
    expect(await l.earnShare(payment({ currency: 'EUR' }))).toBeNull();
    expect(await lines()).toEqual([]);
  });

  it('writes one line for a payment however often it is replayed', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 3_000 }, op);
    const p = payment();
    await l.earnShare(p);
    await l.earnShare(p);
    expect(await l.earnShare(p)).toBeNull();
    expect((await lines()).map((r) => [r.kind, r.amountMinor])).toEqual([['share', 3_000]]);
  });

  it('keeps a written line when the terms change later', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 3_000 }, op);
    await l.earnShare(payment());
    await t.clock.advance(DAY);
    await terms.set(partner, { model: 'off', shareBp: 0 }, op);
    expect((await lines()).map((r) => r.amountMinor)).toEqual([3_000]);
  });
});

describe('LedgerService.refundShare', () => {
  it('takes the share back at once, once', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_500, payoutDays: 30 }, op);
    const p = payment();
    await l.earnShare(p);
    await t.clock.advance(DAY);
    const refund = await l.refundShare(TENANT, p.paymentId, t.clock.date());
    expect(refund).toMatchObject({ kind: 'refund', amountMinor: -2_500, availableAt: t.clock.date() });
    expect(await l.refundShare(TENANT, p.paymentId, t.clock.date())).toBeNull();
    expect(await l.refundShare(TENANT, 'pay-unknown', t.clock.date())).toBeNull();
    expect(await balanceOf(t.db, partner.id, t.clock.date())).toEqual({ availableMinor: -2_500, pendingMinor: 2_500, nextUnlockAt: new Date(p.settledAt.getTime() + 30 * DAY) });
  });
});

describe('LedgerService.earnGoal', () => {
  const met = (goalNumber: number, userId: string) => ({ tenantId: TENANT, partnerId: partner.id, goalNumber, userId, at: t.clock.date() });

  it('pays the price of the goal after the hold, once per goal and user', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'cpa', cpaHoldDays: 3, goalPrices: { '1': 400, '2': 900 } }, op);
    const line = await l.earnGoal(met(1, buyer));
    expect(line).toMatchObject({ kind: 'cpa', amountMinor: 400, goalNumber: 1, availableAt: new Date(t.clock.date().getTime() + 3 * DAY) });
    expect(await l.earnGoal(met(1, buyer))).toBeNull();
    expect(await l.earnGoal(met(3, buyer))).toBeNull();
  });

  it('applies the CPA rule of the terms in force: first, then highest', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'cpa', cpaRule: 'first', goalPrices: { '1': 400, '2': 900, '3': 1_500 } }, op);
    await l.earnGoal(met(1, buyer));
    expect(await l.earnGoal(met(2, buyer))).toBeNull();
    await t.clock.advance(1_000);
    await terms.set(partner, { cpaRule: 'highest' }, op);
    expect((await l.earnGoal(met(3, buyer)))?.amountMinor).toBe(1_100);
  });
});

describe('payable', () => {
  it('pays each goal in full, the first goal only, or the top-up to the highest price', () => {
    const earned = { minor: 400, lines: 1 };
    expect([payable('each', 900, earned), payable('first', 900, earned), payable('highest', 900, earned), payable('highest', 300, earned)]).toEqual([900, 0, 500, 0]);
  });
});

describe('the ledger sums', () => {
  it('give balances and an earnings table equal to the shares minus the refunds', async () => {
    // A seeded run of payments and refunds over 40 days: the sums of the lines must equal the
    // sums computed from the payments alone.
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 1_750, payoutDays: 7 }, op);
    const start = t.clock.date();
    const random = seededRandom(7);
    let earned = 0;
    let refunded = 0;
    let pending = 0;
    const days = 40;
    const paid: { p: SharePayment; share: number }[] = [];
    for (let day = 0; day < days; day += 1) {
      // set() moves the time without running the sleeps of the interval tasks for each second of a day.
      t.clock.set(new Date(t.clock.now() + DAY).toISOString());
      const p = payment({ netMinor: 100 + Math.floor(random() * 50_000) });
      await l.earnShare(p);
      paid.push({ p, share: shareOf(p.netMinor, 1_750) });
      if (random() < 0.25) {
        const victim = paid[Math.floor(random() * paid.length)];
        if (victim !== undefined && (await l.refundShare(TENANT, victim.p.paymentId, t.clock.date())) !== null) refunded += victim.share;
      }
    }
    const now = t.clock.date();
    for (const { p, share } of paid) {
      earned += share;
      if (p.settledAt.getTime() + 7 * DAY > now.getTime()) pending += share;
    }
    expect(await balanceOf(t.db, partner.id, now)).toMatchObject({ availableMinor: earned - refunded - pending, pendingMinor: pending });
    const rows = await earningsOf(t.db, partner.id, { group: 'week', from: start, now });
    expect(rows.reduce((s, r) => s + r.netMinor, 0)).toBe(earned - refunded);
    expect(rows.reduce((s, r) => s + r.payments, 0)).toBe(days);
  });
});

// LedgerService on PGlite: each earning uses the terms in force at its fact, a line waits for its
// hold, a refund takes the share back at once, a replay writes nothing, and the balances are the
// sums of the lines.
import { claims } from '@launchwrighthq/referrals/schema';
import { seededRandom } from '@launchwrighthq/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNERS, type PartnerRow } from '../../../src/index.mts';
import { ledger } from '../../../src/schema.mts';
import { payable, type SharePayment } from '../../../src/services/ledger.mts';
import { shareOf } from '../../../src/services/ledger-base.mts';
import { balanceOf, earningsOf, shareBasesOf } from '../../../src/services/ledger-read.mts';
import { TENANT } from '../../support/app.mts';
import { eventsOf, type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';

const DAY = 86_400_000;
const op = operatorActor('operator-1');

let t: MoneyApp;
let partner: PartnerRow;
let buyer: string;
let seq = 0;

const payment = (overrides: Partial<SharePayment> = {}): SharePayment => {
  seq += 1;
  return { tenantId: TENANT, paymentId: `pay-${seq}`, userId: buyer, priceMinor: 10_000n, feeMinor: null, currency: 'USD', settledAt: t.clock.date(), ...overrides };
};

/** The refund of a whole payment. */
const whole = (paymentId: string) => ({ tenantId: TENANT, paymentId, refundRef: `re-${paymentId}`, back: 'whole' as const, at: t.clock.date() });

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
    t.clock.set(new Date(t.clock.now() + DAY).toISOString());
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
    t.clock.set(new Date(t.clock.now() + DAY).toISOString());
    await terms.set(partner, { model: 'off', shareBp: 0 }, op);
    expect((await lines()).map((r) => r.amountMinor)).toEqual([3_000]);
  });
});

describe('the base of a share', () => {
  it('is the price without its fee, or the price when nobody named a fee', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_000 }, op);
    const net = await l.earnShare(payment({ feeMinor: 500n }));
    const price = await l.earnShare(payment());
    const free = await l.earnShare(payment({ feeMinor: 0n }));
    expect([net, price, free].map((r) => [r?.amountMinor, r?.baseKind, r?.baseMinor, r?.baseCurrency])).toEqual([
      [1_900, 'net', 9_500n, 'USD'],
      [2_000, 'price', 10_000n, 'USD'],
      [2_000, 'net', 10_000n, 'USD'],
    ]);
    expect(await shareBasesOf(t.db, partner.id)).toEqual({ net: 2, price: 1 });
  });
});

describe('the partner of a user', () => {
  it('stays the partner of the claimed link when the owner changes', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_000 }, op);
    const before = await l.earnShare(payment());
    const heir = (await t.signUp('heir')).userId;
    await t.app.get(PARTNERS).setOwner(TENANT, partner.id, heir, op);
    // The old owner starts another partner: the user stays with the partner of the link.
    await t.partner(partner.ownerId, 'second');
    const after = await l.earnShare(payment());
    expect([before?.partnerId, after?.partnerId]).toEqual([partner.id, partner.id]);
  });
});

describe('a payment that went back before it settled', () => {
  it('gets the share and its refund', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_000 }, op);
    await l.earnShare(payment({ reversed: true }));
    expect((await lines()).map((r) => [r.kind, r.amountMinor]).sort()).toEqual([
      ['refund', -2_000],
      ['share', 2_000],
    ]);
  });

  it('keeps a dispute that was lost before the settlement', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_000 }, op);
    const p = payment();
    await l.dispute({ tenantId: TENANT, paymentId: p.paymentId, disputeRef: 'dp-1', state: 'lost', userId: buyer, at: t.clock.date() });
    await l.earnShare(p);
    expect((await lines()).map((r) => [r.kind, r.amountMinor]).sort()).toEqual([
      ['refund', -2_000],
      ['share', 2_000],
    ]);
  });
});

describe('partners.ledger_line', () => {
  it('leaves with each new line, in the transaction of the line, and not with a replay', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_000 }, op);
    const p = payment();
    const line = await l.earnShare(p);
    await l.earnShare(p);
    await expect(
      t.db.transaction(async (tx) => {
        await l.earnShare(payment(), { tx });
        throw new Error('undo');
      }),
    ).rejects.toThrow('undo');
    expect(await eventsOf(t.db, 'partners.ledger_line')).toEqual([
      expect.objectContaining({ lineId: line?.id, partnerId: partner.id, tenantId: TENANT, kind: 'share', amountMinor: 2_000, currency: 'USD', paymentId: p.paymentId, userId: buyer, payoutId: null, goalNumber: null }),
    ]);
  });
});

describe('LedgerService.refundShare', () => {
  it('takes the share back at once, once', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_500, payoutDays: 30 }, op);
    const p = payment();
    await l.earnShare(p);
    t.clock.set(new Date(t.clock.now() + DAY).toISOString());
    const refund = await l.refundShare(whole(p.paymentId));
    expect(refund).toMatchObject({ kind: 'refund', amountMinor: -2_500, availableAt: t.clock.date() });
    expect(await l.refundShare(whole(p.paymentId))).toBeNull();
    expect(await l.refundShare(whole('pay-unknown'))).toBeNull();
    expect(await balanceOf(t.db, partner.id, t.clock.date())).toEqual({ availableMinor: -2_500, pendingMinor: 2_500, nextUnlockAt: new Date(p.settledAt.getTime() + 30 * DAY) });
  });
});

describe('a user who claimed the link after the payment', () => {
  it('earns the partner nothing from it', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'share', shareBp: 2_000 }, op);
    const before = payment();
    t.clock.set(new Date(t.clock.now() + DAY).toISOString());
    await t.db.update(claims).set({ claimedAt: t.clock.date() }).where(eq(claims.inviteeId, buyer));
    expect(await l.earnShare(before)).toBeNull();
    expect((await l.earnShare(payment()))?.amountMinor).toBe(2_000);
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

  it('refuses a user whose claim a merge moved, so the fact of the goal is not kept either', async () => {
    const { terms, ledger: l } = services(t);
    await terms.set(partner, { model: 'cpa', goalPrices: { '1': 400 } }, op);
    await t.db.delete(claims).where(eq(claims.inviteeId, buyer));
    await expect(l.earnGoal(met(1, buyer))).rejects.toMatchObject({ code: 'partners.ledger.claim_moved' });
    expect(await lines()).toEqual([]);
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
      const p = payment({ priceMinor: BigInt(100 + Math.floor(random() * 50_000)) });
      await l.earnShare(p);
      paid.push({ p, share: shareOf(p.priceMinor, 1_750) });
      if (random() < 0.25) {
        const victim = paid[Math.floor(random() * paid.length)];
        if (victim !== undefined && (await l.refundShare(whole(victim.p.paymentId))) !== null) refunded += victim.share;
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

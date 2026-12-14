// The ledger feeds: the outbox handlers of the payment events and the ledger job over a payment
// feed. A replay of an event or a second run of the job writes no line twice.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/index.mts';
import { ledger } from '../../../src/schema.mts';
import { type PaymentEnvelope, type PaymentFeed, paymentHandlers, type RefundedPayment, runLedger, settledPayment } from '../../../src/services/ledger-job.mts';
import type { SharePayment } from '../../../src/services/ledger.mts';
import { TENANT } from '../../support/app.mts';
import { type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';

const DAY = 86_400_000;

let t: MoneyApp;
let partner: PartnerRow;
let buyer: string;

const envelope = <P,>(name: string, payload: P): PaymentEnvelope<P> => ({ id: `evt-${name}`, name, tenant_id: TENANT, occurred_at: t.clock.date().toISOString(), payload });
const settled = (paymentId: string, minor: string, extra: Record<string, unknown> = {}) =>
  envelope('payments.settled', { paymentId, amount: { currency: 'USD', minor }, subject: { type: 'user' as const, id: buyer }, duplicate: false, trial: false, ...extra });
const kinds = async () => (await t.db.select().from(ledger).where(eq(ledger.partnerId, partner.id))).map((r) => [r.kind, r.paymentId, r.amountMinor]);

beforeEach(async () => {
  t = await moneyApp();
  const owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  buyer = (await t.signUp('buyer')).userId;
  await t.claim(owner, buyer);
  await services(t).terms.set(partner, { model: 'share', shareBp: 2_000 }, operatorActor('operator-1'));
  await t.clock.advance(1_000);
});

afterEach(async () => {
  await t.close();
});

describe('settledPayment', () => {
  it('skips an organisation, a duplicate, a trial and a zero amount', () => {
    expect(settledPayment(settled('p1', '5000'))).toMatchObject({ paymentId: 'p1', userId: buyer, netMinor: 5_000, currency: 'USD' });
    expect([settledPayment(settled('p2', '5000', { duplicate: true })), settledPayment(settled('p3', '5000', { trial: true })), settledPayment(settled('p4', '0'))]).toEqual([null, null, null]);
    expect(settledPayment(settled('p5', '5000', { subject: { type: 'org', id: 'o1' } }))).toBeNull();
  });
});

describe('paymentHandlers', () => {
  it('writes a share on settle and takes it back on a full refund or a lost dispute, once each', async () => {
    const h = paymentHandlers(() => services(t).ledger);
    await h['payments.settled']!(settled('p1', '5000') as never);
    await h['payments.settled']!(settled('p1', '5000') as never);
    await h['payments.settled']!(settled('p2', '8000') as never);
    await h['payments.refunded']!(envelope('payments.refunded', { paymentId: 'p1', full: false }) as never);
    await h['payments.refunded']!(envelope('payments.refunded', { paymentId: 'p1', full: true }) as never);
    await h['payments.refunded']!(envelope('payments.refunded', { paymentId: 'p1', full: true }) as never);
    await h['payments.disputed']!(envelope('payments.disputed', { paymentId: 'p2', state: 'open' }) as never);
    await h['payments.disputed']!(envelope('payments.disputed', { paymentId: 'p2', state: 'lost' }) as never);
    expect((await kinds()).sort()).toEqual(
      [
        ['share', 'p1', 1_000],
        ['share', 'p2', 1_600],
        ['refund', 'p1', -1_000],
        ['refund', 'p2', -1_600],
      ].sort(),
    );
  });
});

describe('runLedger', () => {
  it('writes the lines of the payments a lost event missed, and nothing on a second run', async () => {
    const at = t.clock.date();
    const pay: SharePayment = { tenantId: TENANT, paymentId: 'p9', userId: buyer, netMinor: 12_000, currency: 'USD', settledAt: at };
    const back: RefundedPayment = { tenantId: TENANT, paymentId: 'p9', at };
    const asked: [Date, Date][] = [];
    const feed: PaymentFeed = {
      settled: (_db, from, to) => {
        asked.push([from, to]);
        return Promise.resolve([pay]);
      },
      refunded: () => Promise.resolve([back]),
    };
    await t.clock.advance(60_000);
    const first = await runLedger(t.db, services(t).ledger, feed, { clock: t.clock, lookbackMs: DAY });
    const second = await runLedger(t.db, services(t).ledger, feed, { clock: t.clock, lookbackMs: DAY });
    expect([first, second]).toEqual([
      { share: 1, refund: 1 },
      { share: 0, refund: 0 },
    ]);
    expect(asked[0]).toEqual([new Date(t.clock.now() - DAY), t.clock.date()]);
    expect((await kinds()).sort()).toEqual(
      [
        ['share', 'p9', 2_400],
        ['refund', 'p9', -2_400],
      ].sort(),
    );
  });
});

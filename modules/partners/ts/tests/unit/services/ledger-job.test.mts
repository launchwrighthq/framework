// The ledger feeds: the outbox handlers of the payment events and the ledger job over a payment
// feed. A replay of an event or a second run of the job writes no line twice.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/index.mts';
import { ledger } from '../../../src/schema.mts';
import type { MissingQuery, RecordedPayment } from '../../../src/services/ledger-feed.mts';
import { type PaymentEnvelope, type PaymentFeed, paymentHandlers, runLedger, settledPayment } from '../../../src/services/ledger-job.mts';
import { TENANT } from '../../support/app.mts';
import { type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';

const DAY = 86_400_000;

let t: MoneyApp;
let partner: PartnerRow;
let buyer: string;

const usd = (minor: string) => ({ currency: 'USD', minor });
const envelope = <P,>(name: string, payload: P): PaymentEnvelope<P> => ({ id: `evt-${name}`, name, tenant_id: TENANT, occurred_at: t.clock.date().toISOString(), payload });
const settledPayload = (paymentId: string, minor: string, extra: Record<string, unknown> = {}) => ({
  paymentId,
  orderId: `order-${paymentId}`,
  driver: 'fake',
  amount: usd(minor),
  subject: { type: 'user' as const, id: buyer },
  mode: 'payment' as const,
  duplicate: false,
  renewal: false,
  trial: false,
  ...extra,
});
const settled = (paymentId: string, minor: string, extra: Record<string, unknown> = {}) => envelope('payments.settled', settledPayload(paymentId, minor, extra));
const refunded = (paymentId: string, refundRef: string, total: string, price: string) =>
  envelope('payments.refunded', { paymentId, refundRef, refundedTotal: usd(total), paymentAmount: usd(price), full: total === price });
const disputed = (paymentId: string, state: string) => envelope('payments.disputed', { paymentId, disputeRef: `dp-${paymentId}`, state, subject: { type: 'user', id: buyer } });
const kinds = async () => (await t.db.select().from(ledger).where(eq(ledger.partnerId, partner.id))).map((r) => [r.kind, r.paymentId, r.amountMinor]).sort();

beforeEach(async () => {
  t = await moneyApp();
  const owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  buyer = (await t.signUp('buyer')).userId;
  await t.claim(owner, buyer);
  await services(t).terms.set(partner, { model: 'share', shareBp: 2_000 }, operatorActor('operator-1'));
  t.clock.set(new Date(t.clock.now() + 1_000).toISOString());
});

afterEach(async () => {
  await t.close();
});

describe('settledPayment', () => {
  it('skips an organisation, a duplicate, a trial and a zero amount', () => {
    expect(settledPayment(settled('p1', '5000', { fee: usd('175') }))).toMatchObject({ paymentId: 'p1', userId: buyer, priceMinor: 5_000n, feeMinor: 175n, currency: 'USD' });
    expect([settledPayment(settled('p2', '5000', { duplicate: true })), settledPayment(settled('p3', '5000', { trial: true })), settledPayment(settled('p4', '0'))]).toEqual([null, null, null]);
    expect(settledPayment(settled('p5', '5000', { subject: { type: 'org', id: 'o1' } }))).toBeNull();
  });
});

describe('paymentHandlers', () => {
  it('takes the refunded part back on each refund and the rest on a lost dispute, once each', async () => {
    const h = paymentHandlers(() => services(t).ledger);
    const send = (env: PaymentEnvelope<unknown>) => h[env.name]!(env as never);
    for (const env of [settled('p1', '5000'), settled('p1', '5000'), settled('p2', '8000')]) await send(env);
    for (const env of [refunded('p1', 're-1', '1000', '5000'), refunded('p1', 're-1', '1000', '5000'), refunded('p1', 're-2', '5000', '5000')]) await send(env);
    for (const env of [disputed('p2', 'open'), disputed('p2', 'lost'), disputed('p2', 'lost')]) await send(env);
    expect(await kinds()).toEqual(
      [
        ['share', 'p1', 1_000],
        ['share', 'p2', 1_600],
        ['refund', 'p1', -200],
        ['refund', 'p1', -800],
        ['refund', 'p2', -1_600],
      ].sort(),
    );
  });
});

describe('runLedger', () => {
  const recorded = (paymentId: string, extra: Partial<RecordedPayment> = {}): RecordedPayment => ({
    tenantId: TENANT,
    paymentId,
    settledAt: t.clock.date(),
    settled: settledPayload(paymentId, '12000'),
    refunds: [],
    dispute: null,
    ...extra,
  });
  const feedOf = (pages: RecordedPayment[][], asked: MissingQuery[] = []): PaymentFeed => ({
    async missing(q) {
      asked.push(q);
      const at = Number(q.after ?? 0);
      return { payments: pages[at] ?? [], next: at + 1 < pages.length ? String(at + 1) : null };
    },
    payment: async () => null,
  });

  it('writes the lines of the payments a lost event missed, page by page, and nothing on a second run', async () => {
    const at = t.clock.date();
    const back = { at, payload: { paymentId: 'p9', refundRef: 're-9', refundedTotal: usd('12000'), paymentAmount: usd('12000'), full: true } };
    const asked: MissingQuery[] = [];
    const feed = feedOf([[recorded('p9', { settled: settledPayload('p9', '12000', { reversed: true }), refunds: [back] })], [recorded('p10')]], asked);
    t.clock.set(new Date(t.clock.now() + 60_000).toISOString());
    const run = () => runLedger(t.db, services(t).ledger, feed, { clock: t.clock, lookbackMs: DAY });
    expect(await run()).toEqual({ recovered: 2, paid: 0 });
    const first = await kinds();
    await run();
    expect(first).toEqual([['refund', 'p9', -2_400], ['share', 'p10', 2_400], ['share', 'p9', 2_400]].sort());
    expect(await kinds()).toEqual(first);
    expect(asked[0]).toEqual({ of: 'ledger', from: new Date(t.clock.now() - DAY), to: new Date(t.clock.now() + 1), after: null });
  });

  it('writes the other payments when one fails, and then names the failed one', async () => {
    const bad = recorded('p-bad', { settled: settledPayload('p-bad', 'not a number') });
    const run = runLedger(t.db, services(t).ledger, feedOf([[bad, recorded('p1')], [recorded('p2')]]), { clock: t.clock });
    await expect(run).rejects.toMatchObject({ code: 'partners.recovery.failed', context: { payments: ['p-bad'], done: 2 } });
    expect(await kinds()).toEqual([
      ['share', 'p1', 2_400],
      ['share', 'p2', 2_400],
    ]);
  });

  it('gives no new share to a payment that settled before the window', async () => {
    const old = recorded('p-old', { settledAt: new Date(t.clock.now() - 1) });
    await runLedger(t.db, services(t).ledger, feedOf([[old]]), { clock: t.clock, lookbackMs: 0 });
    expect(await kinds()).toEqual([]);
  });
});

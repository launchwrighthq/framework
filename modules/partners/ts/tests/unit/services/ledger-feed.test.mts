// The ledger beside the real `payments` module on its fake driver. The relay of the outbox is off,
// so each event waits in the outbox until a test sends it, in the order that the test picks, or
// never. The default feed and the default rates bind by themselves.
import { type FakePaymentDriver, type FakeWebhookBody, fxRates, PAYMENT_DRIVERS, PAYMENTS } from '@launchwrighthq/payments';
import { outboxEvents } from '@launchwrighthq/queue';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, asc, eq, like } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type PartnerRow, PARTNER_FACT_HOOKS, PARTNER_PAYMENT_FEED } from '../../../src/index.mts';
import { recoverPaymentFacts, runReconcile } from '../../../src/jobs/reconcile.job.mts';
import { facts, ledger, paymentDisputes, unearned } from '../../../src/schema.mts';
import { type PaymentEnvelope, paymentHandlers, runLedger } from '../../../src/services/ledger-job.mts';
import { balanceOf } from '../../../src/services/ledger-read.mts';
import { TENANT } from '../../support/app.mts';
import { type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';

const op = operatorActor('operator-1');
const HOUR = 3_600_000;

let t: MoneyApp;
let partner: PartnerRow;
let buyer: string;
let seq = 0;

/** Moves the time and runs no interval task. */
const later = (ms: number): void => t.clock.set(new Date(t.clock.now() + ms).toISOString());

beforeEach(async () => {
  // `payments` stamps the last change of a payment with the system clock, so the app starts at that time.
  t = await moneyApp({ start: new Date().toISOString(), payments: { default: 'fake', drivers: { fake: {} }, fx: { fixed: { XTR: '0.013' } } } });
  const owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  buyer = (await t.signUp('buyer')).userId;
  await t.claim(owner, buyer);
  await services(t).terms.set(partner, { model: 'share', shareBp: 2_000, payoutDays: 7 }, op);
  later(1_000);
});

afterEach(async () => {
  await t.close();
});

const deliver = (body: Omit<FakeWebhookBody, 'id' | 'type'>) => {
  const fake = t.app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
  const signed = fake.sign({ id: `evt_${(seq += 1)}`, type: 'payment.updated', ...body }, t.clock.date());
  return t.app.get(PAYMENTS).handleWebhook('fake', signed.raw, signed.headers);
};

interface Sale {
  id: string;
  charge: string;
  currency: string;
}

async function buy(minor: number, currency = 'USD', fee?: number): Promise<Sale> {
  const charge = `ch_${(seq += 1)}`;
  const { payment } = await t.app.get(PAYMENTS).checkout({ subject: { tenantId: TENANT, type: 'user', id: buyer }, price: { currency, minor }, title: 'Pro pack', features: [{ feature: 'pro' }] });
  const money = (n: number) => ({ currency, minor: String(n) });
  await deliver({ providerRef: payment.providerRef as string, chargeRef: charge, status: 'succeeded', amount: money(minor), ...(fee === undefined ? {} : { fee: money(fee) }) });
  return { id: payment.id, charge, currency };
}

const refund = (s: Sale, minor: number) => deliver({ chargeRef: s.charge, status: 'refunded', refund: { ref: `re_${(seq += 1)}`, amount: { currency: s.currency, minor: String(minor) } } });
const dispute = (s: Sale, state: 'open' | 'won' | 'lost') => deliver({ chargeRef: s.charge, status: 'disputed', dispute: { ref: `dp_${s.id}`, state } });

/** The payment events in the outbox, as the relay gives them. */
async function outbox(): Promise<PaymentEnvelope<never>[]> {
  const rows = await t.db.select().from(outboxEvents).where(like(outboxEvents.name, 'payments.%')).orderBy(asc(outboxEvents.occurredAt), asc(outboxEvents.id));
  return rows.filter((r) => ['payments.settled', 'payments.refunded', 'payments.disputed'].includes(r.name)).map((r) => ({ id: r.id, name: r.name, tenant_id: r.tenantId, occurred_at: r.occurredAt.toISOString(), payload: r.payload as never }));
}

const send = async (events: PaymentEnvelope<never>[]): Promise<void> => {
  const handlers = paymentHandlers(() => services(t).ledger);
  for (const e of events) await handlers[e.name]!(e);
};

const lines = async () => (await t.db.select().from(ledger).where(eq(ledger.partnerId, partner.id)).orderBy(asc(ledger.createdAt))).map((r) => [r.kind, r.amountMinor]);
const balance = async (at = t.clock.date()) => {
  const b = await balanceOf(t.db, partner.id, at);
  return [b.availableMinor, b.pendingMinor];
};
const runJob = () => runLedger(t.db, services(t).ledger, t.app.get(PARTNER_PAYMENT_FEED), { clock: t.clock });

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

/** What happens to a payment of 100.00 USD at a share of 20 percent, and the balance after its payout days. */
const STORIES: Array<{ name: string; steps: Array<(s: Sale) => Promise<unknown>>; ends: [available: number, pending: number] }> = [
  { name: 'a settlement', steps: [], ends: [2_000, 0] },
  { name: 'a partial refund', steps: [(s) => refund(s, 3_000)], ends: [1_400, 0] },
  { name: 'two partial refunds', steps: [(s) => refund(s, 3_000), (s) => refund(s, 2_500)], ends: [900, 0] },
  { name: 'a partial refund, then the rest', steps: [(s) => refund(s, 3_333), (s) => refund(s, 6_667)], ends: [0, 0] },
  { name: 'an open dispute', steps: [(s) => dispute(s, 'open')], ends: [0, 2_000] },
  { name: 'a won dispute', steps: [(s) => dispute(s, 'open'), (s) => dispute(s, 'won')], ends: [2_000, 0] },
  { name: 'a lost dispute', steps: [(s) => dispute(s, 'open'), (s) => dispute(s, 'lost')], ends: [0, 0] },
  { name: 'a partial refund and a won dispute', steps: [(s) => refund(s, 3_000), (s) => dispute(s, 'open'), (s) => dispute(s, 'won')], ends: [1_400, 0] },
  { name: 'a partial refund and a lost dispute', steps: [(s) => refund(s, 3_000), (s) => dispute(s, 'open'), (s) => dispute(s, 'lost')], ends: [0, 0] },
];

describe('the balance after the events of a payment', () => {
  it.each(STORIES)('is the same in every order of the events: $name', async ({ steps, ends }) => {
    const sale = await buy(10_000);
    for (const step of steps) await step(sale);
    const events = await outbox();
    expect(events).toHaveLength(steps.length + 1);
    const unlocked = new Date(t.clock.now() + 8 * 24 * HOUR);
    const wrong: unknown[] = [];
    for (const order of permutations(events)) {
      await t.db.delete(ledger);
      await t.db.delete(paymentDisputes);
      await send(order);
      await send(order);
      const got = await balance(unlocked);
      if (String(got) !== String(ends)) wrong.push([order.map((e) => e.name), got]);
    }
    expect(wrong).toEqual([]);
  });

  it.each(STORIES)('comes from the job when every event is lost: $name', async ({ steps, ends }) => {
    const sale = await buy(10_000);
    for (const step of steps) await step(sale);
    later(60_000);
    expect(await runJob()).toEqual({ recovered: 1, paid: 0 });
    expect(await balance(new Date(t.clock.now() + 8 * 24 * HOUR))).toEqual(ends);
    expect(await runJob()).toEqual({ recovered: 0, paid: 0 });
  });
});

describe('the default feed', () => {
  it('gives only the payments that miss a line, a refund line or a dispute', async () => {
    const whole = await buy(5_000);
    await send(await outbox());
    const partly = await buy(6_000);
    await send((await outbox()).filter((e) => e.name === 'payments.settled'));
    await refund(partly, 1_000);
    const stranger = (await t.signUp('stranger')).userId;
    const own = buyer;
    buyer = stranger;
    await buy(7_000);
    buyer = own;
    later(60_000);
    const now = t.clock.now();
    const page = await t.app.get(PARTNER_PAYMENT_FEED).missing({ of: 'ledger', from: new Date(now - HOUR), to: new Date(now + 1), after: null });
    expect(page.payments.map((p) => p.paymentId)).toEqual([partly.id]);
    expect(whole.id).not.toBe(partly.id);
    await runJob();
    expect(await lines()).toEqual([
      ['share', 1_000],
      ['share', 1_200],
      ['refund', -200],
    ]);
  });

  it('gives no payment again and again when its share is below one minor unit', async () => {
    await buy(4);
    later(60_000);
    expect(await runJob()).toEqual({ recovered: 0, paid: 0 });
  });

  it('writes the paid and the refunded facts of lost events, and survives a failed delivery check', async () => {
    const sale = await buy(5_000);
    const other = await buy(3_000);
    await refund(sale, 5_000);
    later(60_000);
    const deps = { hooks: t.app.get(PARTNER_FACT_HOOKS), feed: t.app.get(PARTNER_PAYMENT_FEED), clock: t.clock };
    const broken = { requeue: () => Promise.reject(new Error('the queue is down')) };
    await expect(runReconcile({ ...deps, deliveries: broken })).rejects.toThrow('the queue is down');
    const rows = await t.db.select().from(facts).where(eq(facts.partnerId, partner.id)).orderBy(asc(facts.kind), asc(facts.subject));
    const paid = [sale.id, other.id].sort();
    expect(rows.map((r) => [r.kind, r.subject])).toEqual([['user.paid', paid[0]], ['user.paid', paid[1]], ['user.paid_first', ''], ['user.refunded', sale.id]]);
    expect(await recoverPaymentFacts(deps)).toBe(0);
  });

  it('gives no payment that settled before the claim of its user', async () => {
    await buy(5_000);
    later(60_000);
    await t.db.update(claims).set({ claimedAt: t.clock.date() }).where(eq(claims.inviteeId, buyer));
    await send(await outbox());
    expect(await runJob()).toEqual({ recovered: 0, paid: 0 });
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    expect(await recoverPaymentFacts({ hooks, feed: t.app.get(PARTNER_PAYMENT_FEED), clock: t.clock })).toBe(0);
    const [event] = await outbox();
    await hooks.paid(TENANT, event?.payload as never, new Date(event?.occurred_at ?? 0));
    expect([await lines(), await t.db.select().from(facts).where(eq(facts.kind, 'user.paid'))]).toEqual([[], []]);
  });

  it('runs the delivery check when a payment fact fails', async () => {
    await buy(5_000);
    later(60_000);
    let checked = 0;
    const deliveries = { requeue: async () => (checked += 1) };
    const hooks = { recover: () => Promise.reject(new Error('no')) };
    await expect(runReconcile({ deliveries, hooks, feed: t.app.get(PARTNER_PAYMENT_FEED), clock: t.clock })).rejects.toMatchObject({ code: 'partners.recovery.failed' });
    expect(checked).toBe(1);
  });
});

describe('a payment in another currency', () => {
  const today = () => t.clock.date().toISOString().slice(0, 10);
  const addRate = (value: string) => t.db.insert(fxRates).values({ currency: 'EUR', day: today(), value, quoted: 'usd_per_unit', source: 'test', fetchedAt: t.clock.date() });
  const row = async (paymentId: string) => (await t.db.select().from(ledger).where(and(eq(ledger.paymentId, paymentId), eq(ledger.kind, 'share'))))[0];

  it('earns in the currency of the partner at the rate of its day, from the amount after the fee', async () => {
    await addRate('1.25');
    const eur = await buy(10_000, 'EUR', 400);
    const stars = await buy(500, 'XTR');
    await send(await outbox());
    // 96.00 EUR at 1.25 is 120.00 USD, and 500 Stars at 0.013 are 6.50 USD.
    expect(await row(eur.id)).toMatchObject({ amountMinor: 2_400, currency: 'USD', baseMinor: 9_600n, baseCurrency: 'EUR', baseKind: 'net', rateDay: today(), rateSource: 'test' });
    expect(Number((await row(eur.id))?.rate)).toBe(1.25);
    expect(await row(stars.id)).toMatchObject({ amountMinor: 130, currency: 'USD', baseMinor: 500n, baseCurrency: 'XTR', baseKind: 'price', rateSource: 'fixed' });
  });

  it('waits without a rate, and the job pays it once a rate exists, less what went back', async () => {
    const kept = await buy(10_000, 'EUR');
    const partly = await buy(10_000, 'EUR');
    const gone = await buy(10_000, 'EUR');
    await refund(partly, 5_000);
    await refund(gone, 10_000);
    await send(await outbox());
    expect(await lines()).toEqual([]);
    const states = async () => new Map((await t.db.select().from(unearned)).map((r) => [r.paymentId, [r.state, r.refundedMinor]]));
    expect(await states()).toEqual(new Map([[kept.id, ['waiting', 0n]], [partly.id, ['waiting', 5_000n]], [gone.id, ['closed', 10_000n]]]));
    later(60_000);
    expect(await runJob()).toEqual({ recovered: 0, paid: 0 });
    await addRate('1.10');
    expect(await runJob()).toEqual({ recovered: 0, paid: 2 });
    expect((await lines()).sort()).toEqual([['refund', -1_100], ['share', 2_200], ['share', 2_200]]);
    expect(await runJob()).toEqual({ recovered: 0, paid: 0 });
  });
});

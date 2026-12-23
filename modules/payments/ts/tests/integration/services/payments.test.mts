// On Postgres, where two transactions really overlap: a webhook replayed twice at
// the same time settles once. PGlite runs one transaction at a time, so this runs on the test
// Postgres of lw test.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { type Clock, createContainer } from '@launchwrighthq/kernel';
import { outboxEvents } from '@launchwrighthq/queue';
import { fakeClock } from '@launchwrighthq/testing';
import { asc, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { EntitlementService, entitlements, FakePaymentDriver, PaymentManager, payments, PaymentService, type Subject } from '../../../src/index.mts';
import { settlementTables } from '../../../src/testing/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const SUBJECT = { tenantId: TENANT, type: 'user' as const, id: 'u1' };
const worker = await committedDb({ tables: settlementTables });
let db: Db | undefined;

afterAll(async () => {
  await db?.close();
});

async function setup(clock?: Clock): Promise<{ service: PaymentService; fake: FakePaymentDriver; db: Db }> {
  // A pool: the concurrent webhooks run on several connections.
  db ??= await createDb({ driver: 'pg', url: worker.url });
  const timed = clock ? { clock } : {};
  const fake = new FakePaymentDriver({}, timed);
  const manager = new PaymentManager({ default: 'fake', drivers: { fake: {} } }, createContainer());
  manager.extend('fake', () => fake);
  const service = new PaymentService({ db, drivers: manager, entitlements: new EntitlementService({ db, ...timed }), ...timed });
  return { service, fake, db };
}

describe('settlement race on Postgres', () => {
  it('reserves the refundable balance before two operators refund the same payment', async () => {
    const { service, fake } = await setup();
    const { payment } = await service.checkout({ subject: SUBJECT, price: { currency: 'USD', minor: 999 }, title: 'Pro' });
    await service.apply('fake', { providerRef: payment.providerRef as string, status: 'succeeded', occurredAt: START, raw: null });
    const actor = { userId: 'operator', tenantId: TENANT, via: 'system' as const };
    const results = await Promise.allSettled([service.refund(actor, payment.id, 600, undefined, 'first'), service.refund(actor, payment.id, 600, undefined, 'second')]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(fake.refunds).toHaveLength(1);
    expect((await service.getPayment(TENANT, payment.id))?.refunded).toBe(600n);
  });

  it('settles once when the same webhook arrives twice at the same time', async () => {
    const { service, fake, db } = await setup();
    const { order, payment } = await service.checkout({ subject: SUBJECT, price: { currency: 'USD', minor: 999 }, title: 'Pro', features: [{ feature: 'pro' }] });
    const signed = fake.sign({ id: `evt_${payment.id}`, type: 'payment.updated', providerRef: payment.providerRef as string, status: 'succeeded', amount: { currency: 'USD', minor: '999' } });
    const outcomes = await Promise.all([1, 2, 3, 4].map(() => service.handleWebhook('fake', signed.raw, signed.headers)));
    expect(outcomes.sort()).toEqual(['duplicate', 'duplicate', 'duplicate', 'settled']);
    const settled = await db.select().from(outboxEvents).where(eq(outboxEvents.name, 'payments.settled'));
    expect(settled.filter((e) => (e.payload as { orderId: string }).orderId === order.id)).toHaveLength(1);
    expect(await db.select().from(entitlements).where(eq(entitlements.sourceRef, order.id))).toHaveLength(1);
    expect((await service.getOrder(TENANT, order.id))?.state).toBe('paid');
  });

  it('settles once when a webhook and a poll (two event ids) arrive at the same time', async () => {
    const { service, fake, db } = await setup();
    const { order, payment } = await service.checkout({ subject: SUBJECT, price: { currency: 'USD', minor: 999 }, title: 'Pro', features: [{ feature: 'pro' }] });
    const ref = payment.providerRef as string;
    const webhook = fake.sign({ id: `evt_a_${payment.id}`, type: 'payment.updated', providerRef: ref, status: 'succeeded', amount: { currency: 'USD', minor: '999' } });
    const outcomes = await Promise.all([
      service.handleWebhook('fake', webhook.raw, webhook.headers),
      service.apply('fake', { providerRef: ref, status: 'succeeded', amount: { currency: 'USD', minor: 999n }, occurredAt: new Date(), raw: null }),
      service.apply('fake', { providerRef: ref, status: 'succeeded', amount: { currency: 'USD', minor: 999n }, occurredAt: new Date(), raw: null }),
    ]);
    expect(outcomes.sort()).toEqual(['already', 'already', 'settled']);
    const settled = await db.select().from(outboxEvents).where(eq(outboxEvents.name, 'payments.settled'));
    expect(settled.filter((e) => (e.payload as { orderId: string }).orderId === order.id)).toHaveLength(1);
    expect(await db.select().from(entitlements).where(eq(entitlements.sourceRef, order.id))).toHaveLength(1);
  });

  it('applies one refund ref once when it arrives twice at the same time', async () => {
    const { service, fake, db } = await setup();
    const { payment } = await service.checkout({ subject: SUBJECT, price: { currency: 'USD', minor: 999 }, title: 'Pro' });
    const ref = payment.providerRef as string;
    await service.apply('fake', { providerRef: ref, status: 'succeeded', occurredAt: new Date(), raw: null });
    const refund = (id: string) => fake.sign({ id, type: 'payment.updated', providerRef: ref, status: 'refunded', refund: { ref: `re_${payment.id}`, amount: { currency: 'USD', minor: '400' } } });
    const [a, b] = [refund(`evt_r1_${payment.id}`), refund(`evt_r2_${payment.id}`)];
    const outcomes = await Promise.all([service.handleWebhook('fake', a.raw, a.headers), service.handleWebhook('fake', b.raw, b.headers)]);
    expect(outcomes.sort()).toEqual(['already', 'refunded']);
    expect((await db.select().from(payments).where(eq(payments.id, payment.id)))[0]).toMatchObject({ state: 'partially_refunded', refunded: 400n });
  });
});

const DAY_MS = 86_400_000;
const START = new Date('2026-03-01T00:00:00Z');

/** A user of its own per test, because the rows of this database stay. */
const buyer = (id: string): Subject => ({ tenantId: TENANT, type: 'user', id });

/** Orders `days` of each feature once. The returned call settles the payment. */
async function order(service: PaymentService, subject: Subject, features: string[], days: number) {
  const { payment } = await service.checkout({ subject, price: { currency: 'USD', minor: 999 }, title: 'Pro', features: features.map((feature) => ({ feature, days })) });
  return () => service.apply('fake', { providerRef: payment.providerRef as string, status: 'succeeded', amount: { currency: 'USD', minor: 999n }, occurredAt: new Date(), raw: null });
}

/** The start and the end of each row of one feature, in days after `START`. */
async function windows(db: Db, subject: Subject, feature: string): Promise<number[][]> {
  const rows = await db.select().from(entitlements).where(eq(entitlements.subjectId, subject.id)).orderBy(asc(entitlements.validFrom));
  return rows.filter((r) => r.feature === feature).map((r) => [r.validFrom, r.validUntil].map((at) => ((at?.getTime() ?? Number.NaN) - START.getTime()) / DAY_MS));
}

describe('one-time purchases of a number of days on Postgres', () => {
  it('starts a second purchase at the end of the first', async () => {
    const clock = fakeClock(START.toISOString());
    const { service, db } = await setup(clock);
    const subject = buyer('stack-1');
    await (await order(service, subject, ['pro'], 30))();
    clock.advance(10 * DAY_MS);
    await (await order(service, subject, ['pro'], 30))();
    expect(await windows(db, subject, 'pro')).toEqual([[0, 30], [30, 60]]);
  });

  it('adds the full days of two purchases that settle at the same time', async () => {
    const { service, db } = await setup(fakeClock(START.toISOString()));
    const subject = buyer('stack-2');
    // Opposite feature orders deadlock when a grant takes its locks in the order of the request.
    const settle = [await order(service, subject, ['pro', 'export'], 30), await order(service, subject, ['export', 'pro'], 30)];
    expect(await Promise.all(settle.map((run) => run()))).toEqual(['settled', 'settled']);
    expect(await windows(db, subject, 'pro')).toEqual([[0, 30], [30, 60]]);
    expect(await windows(db, subject, 'export')).toEqual([[0, 30], [30, 60]]);
  });
});

describe('EntitlementService.grant on Postgres', () => {
  it('grants once per source reference when four calls arrive at the same time', async () => {
    const { db } = await setup();
    const service = new EntitlementService({ db });
    const input = { subject: buyer('once-1'), feature: 'pro', sourceRef: 'gift-1', once: true, metadata: { campaign: 'spring', seats: 3 } };
    const granted = await Promise.all([1, 2, 3, 4].map(() => service.grant(input)));
    expect(new Set(granted.map((g) => g.id)).size).toBe(1);
    expect(granted[0]?.metadata).toEqual({ campaign: 'spring', seats: 3 });
    expect(await db.select().from(entitlements).where(eq(entitlements.sourceRef, 'gift-1'))).toHaveLength(1);
  });
});

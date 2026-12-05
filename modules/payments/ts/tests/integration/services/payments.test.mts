// On Postgres, where two transactions really overlap: a webhook replayed twice at
// the same time settles once. PGlite runs one transaction at a time, so this runs on the test
// Postgres of lw test.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { createContainer } from '@launchwrighthq/kernel';
import { outboxEvents } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { EntitlementService, entitlements, FakePaymentDriver, PaymentManager, payments, PaymentService } from '../../../src/index.mts';
import { settlementTables } from '../../../src/testing/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const SUBJECT = { tenantId: TENANT, type: 'user' as const, id: 'u1' };
const worker = await committedDb({ tables: settlementTables });
let db: Db | undefined;

afterAll(async () => {
  await db?.close();
});

async function setup(): Promise<{ service: PaymentService; fake: FakePaymentDriver; db: Db }> {
  // A pool: the concurrent webhooks run on several connections.
  db ??= await createDb({ driver: 'pg', url: worker.url });
  const fake = new FakePaymentDriver();
  const manager = new PaymentManager({ default: 'fake', drivers: { fake: {} } }, createContainer());
  manager.extend('fake', () => fake);
  const service = new PaymentService({ db, drivers: manager, entitlements: new EntitlementService({ db }) });
  return { service, fake, db };
}

describe('settlement race on Postgres', () => {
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

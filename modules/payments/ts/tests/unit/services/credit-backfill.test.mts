// The credit rows of payments that settled before the credit table: one row per ref of each proof
// string, no change to a settled amount, and a clear stop while the table is missing.
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { credits, type FakeWebhookBody, money, orders, payments } from '../../../src/index.mts';
import { backfillCredits } from '../../../src/services/credit-backfill.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { deliver, failure, makeService, TENANT, USER } from '../../support/service.mts';

const H1 = `0x${'1'.repeat(64)}`;
const H2 = `0x${'2'.repeat(64)}`;

let db: Db | undefined;

afterEach(async () => {
  await db?.close();
  db = undefined;
});

/** One order and one payment row as an older release left them. */
async function insertPayment(target: Db, row: { providerRef: string; state: string; proof: string | null; received: bigint | null; driver?: string }): Promise<string> {
  const [order] = await target
    .insert(orders)
    .values({ tenantId: TENANT, subjectType: 'user', subjectId: 'u1', driver: row.driver ?? 'relay', amount: 999n, currency: 'USD', title: 'Pro pack' })
    .returning();
  const [payment] = await target
    .insert(payments)
    .values({ tenantId: TENANT, orderId: (order as { id: string }).id, driver: row.driver ?? 'relay', providerRef: row.providerRef, state: row.state, amount: 999n, currency: 'USD', received: row.received, proof: row.proof })
    .returning();
  return (payment as { id: string }).id;
}

describe('backfillCredits', () => {
  it('writes one credit row per ref of each settled proof and changes no payment', async () => {
    db = await createPaymentsTestDb();
    const one = await insertPayment(db, { providerRef: '0xa', state: 'succeeded', proof: `8453:${H1}`, received: 999n });
    const two = await insertPayment(db, { providerRef: '0xb', state: 'refunded', proof: `8453:${H1},${H2}`, received: 999n });
    await insertPayment(db, { providerRef: '0xc', state: 'failed', proof: `8453:${H2}`, received: null });
    await insertPayment(db, { providerRef: '0xd', state: 'succeeded', proof: null, received: 999n });
    const before = await db.select().from(payments);

    expect(await backfillCredits(db)).toBe(3);
    const rows = await db.select({ ref: credits.ref, paymentId: credits.paymentId, amount: credits.amount }).from(credits);
    // A proof of two transactions gives each of them the whole amount: the share of each is not known.
    expect(rows.sort((x, y) => `${x.paymentId}${x.ref}`.localeCompare(`${y.paymentId}${y.ref}`))).toEqual(
      [
        { ref: `8453:${H1}`, paymentId: one, amount: 999n },
        { ref: `8453:${H1}`, paymentId: two, amount: 999n },
        { ref: `8453:${H2}`, paymentId: two, amount: 999n },
      ].sort((x, y) => `${x.paymentId}${x.ref}`.localeCompare(`${y.paymentId}${y.ref}`)),
    );
    expect(await db.select().from(payments)).toEqual(before);
  });

  it('writes nothing on a second run', async () => {
    db = await createPaymentsTestDb();
    await insertPayment(db, { providerRef: '0xa', state: 'succeeded', proof: `8453:${H1}`, received: 999n });
    expect(await backfillCredits(db)).toBe(1);
    expect(await backfillCredits(db)).toBe(0);
  });

  it('stops with payments.credits.missing while the credit table does not exist', async () => {
    db = await createTestDb([orders, payments]);
    await insertPayment(db, { providerRef: '0xa', state: 'succeeded', proof: `8453:${H1}`, received: 999n });
    expect((await failure(backfillCredits(db))).code).toBe('payments.credits.missing');
  });

  it('keeps a new payment from taking the fill transaction of a payment that settled before the credit table', async () => {
    const target = await createPaymentsTestDb();
    db = target;
    const world = makeService(target, { checkout: 'deposit', polling: true, proofs: true });
    const old = await insertPayment(target, { providerRef: '0xold', state: 'succeeded', proof: `8453:${H1}`, received: 999n, driver: 'fake' });
    await backfillCredits(target);
    const { payment } = await world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Pro pack' });
    const ref = payment.providerRef as string;
    world.fake.setProof(ref, { received: money('USD', 999), proof: `8453:${H1}`, parts: [{ ref: `8453:${H1}`, received: money('USD', 999) }] });
    const body: FakeWebhookBody = { id: 'evt_new', type: 'payment.updated', providerRef: ref, status: 'succeeded', amount: { currency: 'USD', minor: '999' } };
    expect(await deliver(world, body)).toBe('underpaid');
    expect(await target.select().from(credits).where(eq(credits.paymentId, old))).toHaveLength(1);
  });
});

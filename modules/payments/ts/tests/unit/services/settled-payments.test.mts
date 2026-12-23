// `settledAfter`: the pages by the last change, the window, the extra condition, and the payloads
// that equal the ones of the outbox.
import type { Db } from '@launchwrighthq/db';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FakeWebhookBody, payments } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { deliver, failure, makeService, outbox, type ServiceWorld, USER } from '../../support/service.mts';

let db: Db;
let world: ServiceWorld;

beforeEach(async () => {
  db = await createPaymentsTestDb();
  world = makeService(db);
});

afterEach(async () => {
  await db.close();
});

async function buy(): Promise<{ id: string; ref: string }> {
  const { payment } = await world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 1000 }, title: 'Pro pack', features: [{ feature: 'pro' }] });
  return { id: payment.id, ref: payment.providerRef as string };
}

/** A paid payment. `changedAt` replaces its last change, down to the microsecond. */
async function paid(charge: string, changedAt?: string): Promise<string> {
  const { id, ref } = await buy();
  await deliver(world, { id: `evt_${charge}`, type: 'payment.updated', providerRef: ref, chargeRef: charge, status: 'succeeded', amount: { currency: 'USD', minor: '1000' } });
  if (changedAt !== undefined) await db.execute(sql`update ${payments} set updated_at = ${changedAt}::timestamptz where id = ${id}::uuid`);
  return id;
}

const refund = (charge: string, ref: string, minor: number): FakeWebhookBody => ({
  id: `evt_${ref}`,
  type: 'payment.updated',
  chargeRef: charge,
  status: 'refunded',
  refund: { ref, amount: { currency: 'USD', minor: String(minor) } },
});

const ids = (page: { payments: Array<{ paymentId: string }> }): string[] => page.payments.map((p) => p.paymentId);

describe('settledAfter', () => {
  it('pages in the order of the change, and never skips a payment of the same millisecond', async () => {
    const third = await paid('ch_3', '2026-11-13T10:00:00.000900Z');
    const first = await paid('ch_1', '2026-11-13T10:00:00.000100Z');
    const second = await paid('ch_2', '2026-11-13T10:00:00.000500Z');
    await buy();
    const seen: string[] = [];
    let after: string | null = null;
    do {
      const page = await world.service.settledAfter({ after, limit: 1 });
      seen.push(...ids(page));
      after = page.next;
    } while (after !== null);
    expect(seen).toEqual([first, second, third]);
  });

  it('keeps to the window and to the condition of the caller', async () => {
    await paid('ch_1', '2026-11-13T09:00:00Z');
    const inside = await paid('ch_2', '2026-11-13T10:00:00Z');
    const other = await paid('ch_3', '2026-11-13T10:30:00Z');
    await paid('ch_4', '2026-11-13T11:00:00Z');
    const window = { from: new Date('2026-11-13T10:00:00Z'), to: new Date('2026-11-13T11:00:00Z') };
    expect(ids(await world.service.settledAfter(window))).toEqual([inside, other]);
    expect(ids(await world.service.settledAfter({ ...window, where: eq(payments.id, other) }))).toEqual([other]);
  });

  it('gives the payloads that the settlement, the refunds and the dispute sent', async () => {
    await paid('ch_1');
    await deliver(world, refund('ch_1', 're_1', 300));
    await deliver(world, refund('ch_1', 're_2', 200));
    await deliver(world, { id: 'evt_dp', type: 'payment.updated', chargeRef: 'ch_1', status: 'disputed', dispute: { ref: 'dp_1', state: 'open' } });
    const sent = await outbox(db);
    const of = (name: string) => sent.filter((e) => e.name === name).map((e) => e.payload);
    const [found] = (await world.service.settledAfter()).payments;
    expect([found?.settled]).toEqual(of('payments.settled'));
    expect(found?.refunds.map((r) => r.payload)).toEqual(of('payments.refunded'));
    expect([found?.dispute?.payload]).toEqual(of('payments.disputed'));
  });

  it('marks a payment as reversed after its whole refund', async () => {
    await paid('ch_1');
    await deliver(world, refund('ch_1', 're_1', 1000));
    expect((await world.service.settledAfter()).payments[0]?.settled.reversed).toBe(true);
  });

  it('gives one refund for the money refunded before the refund log', async () => {
    const id = await paid('ch_1');
    await deliver(world, refund('ch_1', 're_1', 300));
    await db.update(payments).set({ refundLog: [] }).where(eq(payments.id, id));
    const [found] = (await world.service.settledAfter()).payments;
    expect(found?.refunds.map((r) => r.payload)).toMatchObject([{ refundRef: 're_1', amount: { minor: '300' }, refundedTotal: { minor: '300' }, full: false }]);
  });

  it('refuses a cursor that it did not give', async () => {
    expect((await failure(world.service.settledAfter({ after: 'x' }))).code).toBe('payments.cursor.invalid');
  });
});

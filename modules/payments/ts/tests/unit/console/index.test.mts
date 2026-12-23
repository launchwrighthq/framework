// The console endpoints of `payments` through `bootConsoleTest`: routes, leaves, tenant scope, the refund and its audit row.
import { AUDIT } from '@launchwrighthq/audit';
import { bootConsoleTest, type ConsoleTest, json, T1, T2 } from '@launchwrighthq/console/testing';
import { queueProvider } from '@launchwrighthq/queue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type EntitlementView, type OrderDetailView, type OrderView, paymentsConsole, type PaymentView, type RefundResultView } from '../../../src/console/index.mts';
import { ENTITLEMENTS, type FakePaymentDriver, PAYMENT_DRIVERS, PAYMENTS, paymentsProvider, type Subject } from '../../../src/index.mts';
import { settlementTables } from '../../../src/testing/index.mts';

const READER = 'u-reader';
const REFUNDER = 'u-refunder';
const NOBODY = 'u-nobody';

interface Seeded {
  paid: { orderId: string; paymentId: string };
  pending: { orderId: string; paymentId: string };
  other: { orderId: string; paymentId: string };
}

let t: ConsoleTest;
let seeded: Seeded;

async function buy(subject: Subject, title: string, settle: boolean): Promise<{ orderId: string; paymentId: string }> {
  const service = t.app.get(PAYMENTS);
  const { order, payment } = await service.checkout({ subject, price: { currency: 'USD', minor: 1000 }, title, features: [{ feature: 'pro' }] });
  if (settle) {
    const fake = t.app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
    const ref = payment.providerRef as string;
    const signed = fake.sign({ id: `evt_${ref}`, type: 'payment.updated', providerRef: ref, status: 'succeeded', amount: { currency: 'USD', minor: '1000' } });
    expect(await service.handleWebhook('fake', signed.raw, signed.headers)).toBe('settled');
  }
  return { orderId: order.id, paymentId: payment.id };
}

beforeEach(async () => {
  t = await bootConsoleTest({
    providers: [queueProvider, paymentsProvider],
    tables: settlementTables,
    config: { payments: { reconcile: { enabled: false } } },
    extensions: [paymentsConsole],
  });
  seeded = {
    paid: await buy({ tenantId: T1, type: 'user', id: 'buyer-1' }, 'Paid', true),
    pending: await buy({ tenantId: T1, type: 'user', id: 'buyer-2' }, 'Pending', false),
    other: await buy({ tenantId: T2, type: 'user', id: 'buyer-3' }, 'Other tenant', true),
  };
  await t.app.get(ENTITLEMENTS).grant({ subject: { tenantId: T1, type: 'user', id: 'buyer-2' }, feature: 'beta' });
  await t.grant(READER, ['console.enter', 'payments.read']);
  await t.grant(REFUNDER, ['console.enter', 'payments.read', 'payments.refund']);
  await t.grant(NOBODY, ['console.enter']);
});

afterEach(async () => {
  await t.close();
});

async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

describe('paymentsConsole', () => {
  it('mounts each route under /v1/console with its id', () => {
    const table = t.routes.routes.map((r) => [r.id, r.method, r.path]);
    expect(table).toEqual(
      expect.arrayContaining([
        ['console.payments.orders.list', 'GET', '/v1/console/payments/orders'],
        ['console.payments.orders.get', 'GET', '/v1/console/payments/orders/:id'],
        ['console.payments.entitlements.list', 'GET', '/v1/console/payments/entitlements'],
        ['console.payments.list', 'GET', '/v1/console/payments'],
        ['console.payments.refund', 'POST', '/v1/console/payments/:id/refund'],
      ]),
    );
  });

  it('answers each read with payments.read, 403 without it, and 401 without an actor', async () => {
    const reads = ['/v1/console/payments/orders', `/v1/console/payments/orders/${seeded.paid.orderId}`, '/v1/console/payments', '/v1/console/payments/entitlements'];
    const statuses: Array<[string, number, number]> = [];
    for (const path of reads) statuses.push([path, (await t.call(READER, path)).status, (await t.call(NOBODY, path)).status]);
    expect(statuses).toEqual(reads.map((path) => [path, 200, 403]));
    expect((await t.call(null, '/v1/console/payments')).status).toBe(401);
  });

  it('lists the orders of the tenant only, newest first, by state, with a total', async () => {
    const all = await body<{ rows: OrderView[]; total: number }>(await t.call(READER, '/v1/console/payments/orders?pageSize=1'));
    expect(all.total).toBe(2);
    expect(all.rows.map((o) => o.title)).toEqual(['Pending']);
    const paid = await body<{ rows: OrderView[]; total: number }>(await t.call(READER, '/v1/console/payments/orders?state=paid'));
    expect(paid).toMatchObject({ total: 1, rows: [{ id: seeded.paid.orderId, state: 'paid', amount: '1000', currency: 'USD' }] });
    expect((await t.call(READER, '/v1/console/payments/orders?state=lost')).status).toBe(400);
  });

  it('reads one order with its payments, and 404 for an order of another tenant', async () => {
    const order = await body<OrderDetailView>(await t.call(READER, `/v1/console/payments/orders/${seeded.paid.orderId}`));
    expect(order).toMatchObject({ id: seeded.paid.orderId, state: 'paid', payments: [{ id: seeded.paid.paymentId, state: 'succeeded', received: '1000' }] });
    const other = await t.call(READER, `/v1/console/payments/orders/${seeded.other.orderId}`);
    expect(other.status).toBe(404);
    expect(await other.json()).toMatchObject({ error: { code: 'payments.not-found' } });
  });

  it('returns relay delivery status only for an authorized order of this tenant', async () => {
    const service = t.app.get(PAYMENTS);
    const calls: string[] = [];
    service.registerRelay('fake', {
      detail: async (tenantId, orderId) => {
        calls.push(`${tenantId}:${orderId}`);
        return { store: 'shop', delivery: 'pending' };
      },
      refund: async () => { throw new Error('Unexpected refund.'); },
      cancel: async () => { throw new Error('Unexpected cancellation.'); },
    });
    const path = `/v1/console/payments/orders/${seeded.paid.orderId}`;
    expect((await t.call(NOBODY, path)).status).toBe(403);
    expect((await t.call(READER, `/v1/console/payments/orders/${seeded.other.orderId}`)).status).toBe(404);
    const order = await body<OrderDetailView>(await t.call(READER, path));
    expect(order.relay).toEqual({ store: 'shop', connection: 'fake', delivery: 'pending' });
    expect(calls).toEqual([`${T1}:${seeded.paid.orderId}`]);
  });

  it('lists the payments of the tenant only, by state and driver', async () => {
    const all = await body<{ rows: PaymentView[]; total: number }>(await t.call(READER, '/v1/console/payments'));
    expect(all.total).toBe(2);
    expect(all.rows.map((p) => p.id)).not.toContain(seeded.other.paymentId);
    const ok = await body<{ rows: PaymentView[]; total: number }>(await t.call(READER, '/v1/console/payments?state=succeeded&driver=fake'));
    expect(ok).toMatchObject({ total: 1, rows: [{ id: seeded.paid.paymentId }] });
    expect(await body(await t.call(READER, '/v1/console/payments?driver=stripe'))).toEqual({ rows: [], total: 0 });
  });

  it('lists the entitlements of the tenant, by user', async () => {
    const all = await body<{ rows: EntitlementView[]; total: number }>(await t.call(READER, '/v1/console/payments/entitlements'));
    expect(all.total).toBe(2);
    expect(all.rows.map((e) => [e.subjectId, e.feature, e.active])).toEqual([
      ['buyer-2', 'beta', true],
      ['buyer-1', 'pro', true],
    ]);
    const one = await body<{ rows: EntitlementView[]; total: number }>(await t.call(READER, '/v1/console/payments/entitlements?userId=buyer-1'));
    expect(one).toMatchObject({ total: 1, rows: [{ subjectId: 'buyer-1', source: 'order', sourceRef: seeded.paid.orderId }] });
  });

  it('refunds through the service: one transition, one audit row with the reason', async () => {
    const path = `/v1/console/payments/${seeded.paid.paymentId}/refund`;
    expect((await t.call(READER, path, json('POST', { requestId: 'denied' }))).status).toBe(403);
    expect((await t.call(REFUNDER, path, json('POST', {}))).status).toBe(400);

    const request = { requestId: 'first', amount: 300, reason: 'late delivery' };
    const partial = await t.call(REFUNDER, path, json('POST', request));
    expect(partial.status).toBe(200);
    expect(await body<RefundResultView>(partial)).toMatchObject({ status: 'succeeded', payment: { state: 'partially_refunded', refunded: '300' } });
    const repeated = await body<RefundResultView>(await t.call(REFUNDER, path, json('POST', request)));
    expect(repeated).toMatchObject({ status: 'succeeded', payment: { refunded: '300' } });
    expect((await t.call(REFUNDER, path, json('POST', { ...request, amount: 200 }))).status).toBe(409);
    const rest = await body<RefundResultView>(await t.call(REFUNDER, path, json('POST', { requestId: 'second', amount: '700' })));
    expect(rest.payment).toMatchObject({ state: 'refunded', refunded: '1000' });
    expect((await t.call(REFUNDER, path, json('POST', { requestId: 'second', amount: '700' }))).status).toBe(200);
    expect((t.app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver).refunds).toHaveLength(2);
    expect((await t.app.get(PAYMENTS).getOrder(T1, seeded.paid.orderId))?.state).toBe('refunded');

    const rows = (await t.app.get(AUDIT).query({ tenantId: T1, limit: 20 })).rows.filter((r) => r.action === 'payments.refund');
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.entity === 'payments.payment' && r.entityId === seeded.paid.paymentId)).toBe(true);
    expect(rows.map((r) => r.meta)).toContainEqual({ reason: 'late delivery' });
  });

  it('answers a refusal with 4xx and the module code', async () => {
    const pending = await t.call(REFUNDER, `/v1/console/payments/${seeded.pending.paymentId}/refund`, json('POST', { requestId: 'pending' }));
    expect(pending.status).toBe(409);
    expect(await pending.json()).toMatchObject({ error: { code: 'payments.refund.state' } });

    const tooMuch = await t.call(REFUNDER, `/v1/console/payments/${seeded.paid.paymentId}/refund`, json('POST', { requestId: 'big', amount: 5000 }));
    expect(tooMuch.status).toBe(400);
    expect(await tooMuch.json()).toMatchObject({ error: { code: 'payments.refund.amount' } });

    const other = await t.call(REFUNDER, `/v1/console/payments/${seeded.other.paymentId}/refund`, json('POST', { requestId: 'other' }));
    expect(other.status).toBe(404);
    expect(await other.json()).toMatchObject({ error: { code: 'payments.not-found' } });

    expect((await t.call(REFUNDER, `/v1/console/payments/${seeded.paid.paymentId}/refund`, json('POST', { requestId: 'negative', amount: -1 }))).status).toBe(400);
    expect((await t.app.get(PAYMENTS).getPayment(T1, seeded.paid.paymentId))?.state).toBe('succeeded');
  });
});

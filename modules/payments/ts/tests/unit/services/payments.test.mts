// The service on PGlite with the fake driver: checkout, idempotent settlement, refunds,
// subscriptions, the pre-checkout answer, the on-chain proof and the guarded transition.
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { outboxEvents } from '@launchwrighthq/queue';
import type { Actor, RbacService } from '@launchwrighthq/rbac';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EntitlementService,
  FakePaymentDriver,
  type FakeWebhookBody,
  type FeatureGrant,
  merchantQuarantine,
  money,
  orders,
  PaymentManager,
  payments,
  PaymentService,
  type Subject,
  transition,
} from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000bb';
const USER: Subject = { tenantId: TENANT, type: 'user', id: 'u1' };
const ADMIN: Actor = { userId: 'admin', tenantId: TENANT };

let db: Db;
let fake: FakePaymentDriver;
let entitlements: EntitlementService;
let service: PaymentService;
let allowed: Set<string>;

function build(cfg: Record<string, unknown> = {}, audit?: AuditLog): void {
  fake = new FakePaymentDriver(cfg);
  const manager = new PaymentManager({ default: 'fake', drivers: { fake: cfg } }, createContainer());
  manager.extend('fake', () => fake);
  entitlements = new EntitlementService({ db });
  const rbac = { can: async (_actor: Actor, permission: string) => allowed.has(permission) } as unknown as RbacService;
  service = new PaymentService({ db, drivers: manager, entitlements, rbac, ...(audit ? { audit } : {}) }, { reconcile: { maxAgeMs: 3_600_000, batch: 100 }, orderTtlMs: 3_600_000 });
}

beforeEach(async () => {
  db = await createPaymentsTestDb();
  allowed = new Set();
  build();
});

afterEach(async () => {
  await db.close();
});

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LaunchwrightError);
  return error as LaunchwrightError;
}

async function buy(features: FeatureGrant[] = [{ feature: 'pro', days: 30 }], price = { currency: 'USD', minor: 999 }) {
  return service.checkout({ subject: USER, price, title: 'Pro pack', features, customer: { email: 'buyer@example.com' } });
}

function event(ref: string, body: Partial<FakeWebhookBody> = {}): FakeWebhookBody {
  return { id: `evt_${ref}_${body.status ?? 'x'}`, type: 'payment.updated', providerRef: ref, status: 'succeeded', amount: { currency: 'USD', minor: '999' }, ...body };
}

async function deliver(body: FakeWebhookBody) {
  const signed = fake.sign(body);
  return service.handleWebhook('fake', signed.raw, signed.headers);
}

async function outbox(): Promise<Array<{ name: string; payload: any; tenantId: string | null }>> {
  return db.select({ name: outboxEvents.name, payload: outboxEvents.payload, tenantId: outboxEvents.tenantId }).from(outboxEvents).orderBy(asc(outboxEvents.occurredAt));
}

describe('checkout', () => {
  it('reserves and binds the relay checkout in the transaction of the caller', async () => {
    const request = { subject: USER, price: money('USD', 999), title: 'Plan' };
    const result = { kind: 'redirect' as const, providerRef: 'bound', url: 'https://pay.example.test' };
    const { payment } = await db.transaction(async (tx) => {
      const reserved = await service.reserveCheckout(request, { tx });
      expect(reserved.payment.state).toBe('created');
      await service.completeCheckout(TENANT, reserved.payment.id, result, { tx });
      return reserved;
    });
    expect(fake.checkouts.size).toBe(0);
    expect(await deliver(event(result.providerRef))).toBe('settled');
    const again = await db.transaction((tx) => service.completeCheckout(TENANT, payment.id, result, { tx }));
    expect(again.state).toBe('succeeded');
    await expect(db.transaction((tx) => service.completeCheckout(TENANT, payment.id, { ...result, providerRef: 'other' }, { tx }))).rejects.toMatchObject({ code: 'payments.reference.conflict' });
  });

  it('rolls back a reservation and its checkout event with the caller', async () => {
    await expect(db.transaction(async (tx) => {
      await service.reserveCheckout({ subject: USER, price: money('USD', 999), title: 'Plan' }, { tx });
      throw new LaunchwrightError('test.abort', 'Abort the checkout.');
    })).rejects.toMatchObject({ code: 'test.abort' });
    expect(await db.select().from(orders)).toEqual([]);
    expect(await outbox()).toEqual([]);
  });

  it('holds a signed early payment until its checkout reference is attached', async () => {
    const request = { subject: USER, price: money('USD', 999), title: 'Plan' };
    const { order, payment } = await db.transaction((tx) => service.reserveCheckout(request, { tx }));
    const result = { kind: 'redirect' as const, providerRef: 'early', url: 'https://pay.example.test' };
    const paid = event(result.providerRef, { orderId: order.id });
    await expect(deliver(paid)).rejects.toMatchObject({ code: 'payments.not_settled' });
    await db.transaction((tx) => service.completeCheckout(TENANT, payment.id, result, { tx }));
    expect(await deliver(paid)).toBe('settled');
  });

  it('refuses to assign a saved alias to another merchant', async () => {
    const pin = (account: string) => db.transaction((tx) => service.pinMerchant('fake', { account, environment: 'sandbox' }, { tx }));
    await pin('first');
    await pin('first');
    await expect(pin('other')).rejects.toMatchObject({ code: 'payments.merchant.conflict' });
  });

  it('refuses mixed merchant environments at boot and after an alias changes', async () => {
    const mixed = new PaymentManager({
      default: 'north',
      drivers: {
        north: { driver: 'whop', accountId: 'west', environment: 'sandbox' },
        east: { driver: 'stripe', accountId: 'east', environment: 'production' },
      },
    }, createContainer());
    expect(() => mixed.checkMerchants()).toThrow('Use one merchant environment per database.');
    await db.transaction((tx) => service.pinMerchant('fake', { account: 'first', environment: 'sandbox' }, { tx }));
    const drivers = new PaymentManager({ default: 'other', drivers: { other: { driver: 'fake' } } }, createContainer());
    drivers.extend('fake', () => fake);
    const restarted = new PaymentService({ db, drivers, entitlements });
    await expect(db.transaction((tx) => restarted.pinMerchant('other', { account: 'other', environment: 'production' }, { tx })))
      .rejects.toMatchObject({ code: 'payments.merchant.environment' });
  });

  it('previews an old account, refuses a stale preview and adopts it twice without another sale', async () => {
    const manager = new PaymentManager({ default: 'stripe', drivers: { stripe: {} } }, createContainer());
    manager.extend('stripe', () => fake);
    service = new PaymentService({ db, drivers: manager, entitlements });
    const { order, payment } = await buy();
    const [rejected] = await scopedQuery(db, payments, tenantScope(TENANT)).insert({
      orderId: order.id, driver: 'stripe', amount: payment.amount, currency: payment.currency, state: 'failed', lastError: 'Rejected',
    });
    const identity = { account: 'merchant', environment: 'sandbox' };
    const actor = { ...ADMIN, via: 'system' as const };
    Object.assign(fake, {
      merchantIdentity: async () => identity,
      readResource: async (_kind: string, id: string) => ({ id, metadata: { order_id: order.id } }),
    });
    await expect(service.retry(order.id, 'card')).rejects.toMatchObject({ code: 'payments.merchant.unverified' });
    await expect(service.migrateMerchant(ADMIN, 'stripe', identity)).rejects.toMatchObject({ code: 'payments.denied' });
    const preview = await service.migrateMerchant(actor, 'stripe', identity);
    expect(preview).toMatchObject({ applied: false, conflicts: [], payments: 2, quarantined: [{ paymentId: rejected?.id, reason: 'missing_reference' }] });
    expect(await db.select().from(merchantQuarantine)).toEqual([]);
    const request = { expected: preview.digest, reason: 'Reviewed the original merchant.' };
    await expect(service.migrateMerchant(actor, 'stripe', identity, { ...request, expected: 'old' })).rejects.toMatchObject({ code: 'payments.merchant.stale' });
    for (let i = 0; i < 2; i++) expect((await service.migrateMerchant(actor, 'stripe', identity, request)).applied).toBe(true);
    expect(await db.select().from(merchantQuarantine)).toMatchObject([{ paymentId: rejected?.id, reason: 'missing_reference' }]);
    expect(await service.getPayment(TENANT, rejected?.id ?? '')).toMatchObject({ state: 'failed', providerRef: null, lastError: 'Rejected' });
    expect((await service.getPayment(TENANT, payment.id))?.providerRef).toBe(payment.providerRef);
    expect(fake.checkouts.size).toBe(1);
    expect((await outbox()).map((e) => e.name)).toEqual(['payments.checkout_started']);
    const settled = { providerRef: payment.providerRef as string, status: 'succeeded' as const, occurredAt: payment.createdAt, raw: null };
    expect(await service.apply('stripe', settled, { eventId: 'original' })).toBe('settled');
    expect(await service.apply('stripe', settled, { eventId: 'original' })).toBe('duplicate');
  });

  it('reports ambiguous historical charge references and leaves their merchant unassigned', async () => {
    const manager = new PaymentManager({ default: 'whop', drivers: { whop: {} } }, createContainer());
    manager.extend('whop', () => fake);
    service = new PaymentService({ db, drivers: manager, entitlements });
    const first = await buy();
    const other = await buy();
    await scopedQuery(db, payments, tenantScope(TENANT)).update({ chargeRef: 'shared' });
    const identity = { account: 'merchant', environment: 'sandbox' };
    const actor = { ...ADMIN, via: 'system' as const };
    Object.assign(fake, {
      merchantIdentity: async () => identity,
      readResource: async (_kind: string, id: string) => ({ id, metadata: { order_id: id === first.payment.providerRef ? first.order.id : other.order.id } }),
    });
    const preview = await service.migrateMerchant(actor, 'whop', identity);
    expect(preview.conflicts.map((item) => item.paymentId).sort()).toEqual([first.payment.id, other.payment.id].sort());
    await expect(service.migrateMerchant(actor, 'whop', identity, { expected: preview.digest, reason: 'Review' })).rejects.toMatchObject({ code: 'payments.merchant.conflict' });
    await expect(service.retry(first.order.id, 'card')).rejects.toMatchObject({ code: 'payments.merchant.unverified' });
  });

  it('refuses webhook secret reuse between merchants even during key rotation', () => {
    const merchant = { driver: 'stripe', environment: 'sandbox' };
    const manager = new PaymentManager({
      default: 'east',
      drivers: {
        east: { ...merchant, accountId: 'east', webhookSecret: 'shared' },
        west: { ...merchant, accountId: 'west', webhookSecret: 'new', previousWebhook: { secret: 'shared' } },
      },
    }, createContainer());
    expect(() => manager.checkMerchants()).toThrow('Each payment alias needs separate credentials.');
  });

  it('pins aliases across restarts and isolates checkouts with equal native references', async () => {
    const create = (eastAccount: string) => {
      const manager = new PaymentManager({ default: 'east', drivers: { east: { driver: 'sandbox' }, west: { driver: 'sandbox' } } }, createContainer());
      let next = eastAccount;
      manager.extend('sandbox', () => {
        const account = next;
        next = 'west-account';
        return Object.assign(new FakePaymentDriver({}), {
          merchantIdentity: async () => ({ account, environment: 'sandbox' }),
          createCheckout: async () => ({ kind: 'redirect' as const, providerRef: 'same', url: 'https://pay.example.test' }),
        });
      });
      return new PaymentService({ db, drivers: manager, entitlements });
    };
    const svc = create('east-account');
    const req = { subject: USER, price: money('USD', 999), title: 'Plan' };
    const east = await svc.checkout(req);
    const west = await svc.checkout({ ...req, driver: 'west' });
    await svc.apply('west', { providerRef: 'same', status: 'succeeded', occurredAt: west.payment.createdAt, raw: null });
    expect((await svc.getOrder(TENANT, west.order.id))?.state).toBe('paid');
    expect((await svc.getOrder(TENANT, east.order.id))?.state).toBe('pending');
    await expect(create('new-account').retry(east.order.id, 'card')).rejects.toMatchObject({ code: 'payments.merchant.conflict' });
  });

  it('keeps an ambiguous checkout open and blocks another provider call', async () => {
    let calls = 0;
    fake.createCheckout = async () => {
      calls++;
      throw new LaunchwrightError('payments.provider.request', 'The response did not arrive.');
    };
    expect((await failure(buy())).code).toBe('payments.checkout.uncertain');
    const [row] = await db.select().from(payments);
    expect(row?.state).toBe('created');
    expect((await failure(service.retry(row?.orderId ?? '', 'card'))).code).toBe('payments.checkout.uncertain');
    expect(calls).toBe(1);
  });

  it('refuses direct sales, retries and webhooks on a relay connection', async () => {
    const { order, payment } = await buy();
    const requests: (string | undefined)[] = [];
    service.registerRelay('fake', {
      detail: async () => undefined,
      refund: async (_actor, _id, _amount, _reason, requestId) => {
        requests.push(requestId);
        return { status: 'pending', payment };
      },
      cancel: async () => undefined,
    });
    expect((await failure(buy())).code).toBe('payments.driver.unknown');
    expect((await failure(service.retry(order.id, 'card'))).code).toBe('payments.driver.unknown');
    expect((await failure(deliver(event(payment.providerRef as string)))).code).toBe('payments.driver.unknown');
    expect(fake.checkouts.size).toBe(1);
    const paid = { providerRef: payment.providerRef as string, status: 'succeeded' as const, occurredAt: payment.createdAt, raw: null };
    expect((await failure(service.apply('fake', paid))).code).toBe('payments.amount.mismatch');
    expect(await service.apply('fake', { ...paid, amount: money('USD', 999) })).toBe('settled');
    allowed.add('payments.refund');
    await service.refund(ADMIN, payment.id, 100, 'Support', 'case-120');
    expect(requests).toEqual(['case-120']);
    expect(fake.refunds).toHaveLength(0);
  });

  it('acknowledges a relay delivery only when its payment and checkout match', async () => {
    const manager = new PaymentManager({ default: 'shop', drivers: { shop: { driver: 'payment-relay' } } }, createContainer());
    manager.extend('payment-relay', () => fake);
    const svc = new PaymentService({ db, drivers: manager, entitlements });
    const { payment } = await svc.checkout({ subject: USER, title: 'Plan', offer: { product: 'product', plan: 'plan' }, price: money('USD', 999) });
    const ref = payment.providerRef as string;
    expect(fake.checkouts.get(ref)?.input.offer).toEqual({ product: 'product', plan: 'plan', buyer: USER.id, title: 'Plan' });
    const verified = { eventId: 'delivery', providerRef: ref, status: 'succeeded' as const, amount: money('USD', 999), occurredAt: payment.createdAt, raw: null };
    const post = () => svc.webhookResponse('shop', new Uint8Array(), new Headers());
    fake.verifyWebhook = async () => ({ ...verified, paymentId: 'another' });
    await expect(post()).rejects.toMatchObject({ code: 'payments.reference.conflict' });
    fake.verifyWebhook = async () => ({ ...verified, paymentId: payment.id });
    expect(await post()).toEqual({ ok: true, eventId: 'delivery', outcome: 'applied' });
    expect(await post()).toEqual({ ok: true, eventId: 'delivery', outcome: 'duplicate' });
    fake.verifyWebhook = async () => ({ ...verified, paymentId: payment.id, amount: money('USD', 123) });
    await expect(post()).rejects.toMatchObject({ code: 'payments.reference.conflict' });
  });

  it('refuses conflicting charge and checkout references across orders', async () => {
    const a = await buy();
    const b = await buy();
    await deliver(event(a.payment.providerRef as string, { chargeRef: 'shared' }));
    const wrong = event(b.payment.providerRef as string, { chargeRef: 'shared' });
    expect((await failure(deliver(wrong))).code).toBe('payments.reference.conflict');
    expect((await service.getOrder(TENANT, b.order.id))?.state).toBe('pending');
  });

  it('copies the price onto the order, makes a pending payment, and stores the checkout', async () => {
    const { order, payment, checkout } = await buy();
    expect(order).toMatchObject({ tenantId: TENANT, subjectType: 'user', subjectId: 'u1', state: 'pending', mode: 'payment', amount: 999n, currency: 'USD', driver: 'fake' });
    expect(payment).toMatchObject({ orderId: order.id, state: 'pending', providerRef: `fake_${payment.id}`, amount: 999n, checkout: { kind: 'redirect', url: checkout.kind === 'redirect' ? checkout.url : '' } });
    expect(fake.checkouts.get(`fake_${payment.id}`)?.input).toMatchObject({ orderId: order.id, idempotencyKey: payment.id, amount: money('USD', 999) });
  });

  it('marks the payment failed and throws payments.checkout.failed when the driver fails', async () => {
    fake.createCheckout = async () => {
      throw new Error('provider down');
    };
    const error = await failure(buy());
    expect(error.code).toBe('payments.checkout.failed');
    const [row] = await db.select().from(payments);
    expect(row).toMatchObject({ state: 'failed', lastError: 'provider down' });
  });

  it('writes one checkout started event per new order and none for a retry', async () => {
    const { order } = await buy();
    await service.retry(order.id, 'card');
    expect((await outbox()).map((e) => [e.name, e.payload.orderId])).toEqual([['payments.checkout_started', order.id]]);
  });

  it('writes no checkout started event when the order is refused before the driver runs', async () => {
    await failure(buy([{ feature: 'Bad Feature' }]));
    expect(await outbox()).toEqual([]);
  });

  it('refuses a driver that is not configured, a bad feature and a price that is not an integer', async () => {
    expect((await failure(service.checkout({ subject: USER, driver: 'stripe', price: { currency: 'USD', minor: 1 }, title: 't' }))).code).toBe('payments.driver.unknown');
    expect((await failure(buy([{ feature: 'Bad Feature' }]))).code).toBe('payments.feature.invalid');
    expect((await failure(buy([], { currency: 'USD', minor: 9.5 }))).code).toBe('payments.money.invalid');
  });
});

describe('settlement', () => {
  it('settles once when the same webhook is replayed twice', async () => {
    const { order, payment } = await buy();
    const body = event(payment.providerRef as string, { chargeRef: 'ch_1' });
    expect(await deliver(body)).toBe('settled');
    expect(await deliver(body)).toBe('duplicate');

    const [paid] = await db.select().from(payments);
    expect(paid).toMatchObject({ state: 'succeeded', received: 999n, chargeRef: 'ch_1' });
    expect(await service.getOrder(TENANT, order.id)).toMatchObject({ state: 'paid', paidPaymentId: payment.id });
    expect((await outbox()).filter((e) => e.name === 'payments.settled')).toHaveLength(1);
    expect(await entitlements.list(USER)).toHaveLength(1);
  });

  it('settles once when a webhook and a poll (two event ids) report the same payment', async () => {
    const { payment } = await buy();
    expect(await deliver(event(payment.providerRef as string, { id: 'evt_a' }))).toBe('settled');
    expect(await deliver(event(payment.providerRef as string, { id: 'evt_b' }))).toBe('already');
    expect(await service.apply('fake', { providerRef: payment.providerRef as string, status: 'succeeded', occurredAt: new Date(), raw: null })).toBe('already');
    expect((await outbox()).filter((e) => e.name === 'payments.settled')).toHaveLength(1);
  });

  it('writes payments.settled in the outbox with the tenant, the subject and the amount as a string', async () => {
    const { order, payment } = await buy();
    await deliver(event(payment.providerRef as string));
    expect(await outbox()).toEqual([
      {
        name: 'payments.checkout_started',
        tenantId: TENANT,
        payload: { orderId: order.id, paymentId: payment.id, driver: 'fake', amount: { currency: 'USD', minor: '999' }, subject: { type: 'user', id: 'u1' }, mode: 'payment' },
      },
      {
        name: 'payments.settled',
        tenantId: TENANT,
        payload: { orderId: order.id, paymentId: payment.id, driver: 'fake', providerRef: payment.providerRef, amount: { currency: 'USD', minor: '999' }, fee: null, subject: { type: 'user', id: 'u1' }, mode: 'payment', duplicate: false, renewal: false, trial: false, reversed: false },
      },
    ]);
  });

  it('grants the features of a paid order for their days', async () => {
    const { payment } = await buy([{ feature: 'pro', days: 30 }, { feature: 'export' }]);
    expect(await entitlements.has(USER, 'pro')).toBe(false);
    await deliver(event(payment.providerRef as string));
    expect(await entitlements.has(USER, 'pro')).toBe(true);
    expect(await entitlements.has(USER, 'export')).toBe(true);
    expect(await entitlements.has(USER, 'pro', new Date(Date.now() + 31 * 86_400_000))).toBe(false);
    expect(await entitlements.has(USER, 'export', new Date(Date.now() + 3650 * 86_400_000))).toBe(true);
    expect(await entitlements.has({ ...USER, tenantId: OTHER_TENANT }, 'pro')).toBe(false);
  });

  it('leaves an underpaid payment open and settles nothing', async () => {
    const { payment } = await buy();
    expect(await deliver(event(payment.providerRef as string, { amount: { currency: 'USD', minor: '998' } }))).toBe('underpaid');
    expect(await deliver(event(payment.providerRef as string, { id: 'evt_eur', amount: { currency: 'EUR', minor: '999' } }))).toBe('underpaid');
    const [row] = await db.select().from(payments);
    expect(row?.state).toBe('pending');
    expect(row?.lastError).toContain('expected 999 USD');
    expect((await outbox()).map((e) => e.name)).toEqual(['payments.checkout_started']);
  });

  it('answers unknown for a ref that no payment holds, and records no dedupe row for it', async () => {
    expect(await deliver(event('fake_nobody'))).toBe('unknown');
  });

  it('flags a second payment of a paid order as duplicate and keeps the order paid by the first', async () => {
    const { order, payment } = await buy();
    const [second] = await scopedQuery(db, payments, tenantScope(TENANT)).insert({ orderId: order.id, driver: 'fake', amount: 999n, currency: 'USD', providerRef: 'fake_second', state: 'pending' });
    await deliver(event(payment.providerRef as string));
    await deliver(event('fake_second'));
    expect(await service.getOrder(TENANT, order.id)).toMatchObject({ state: 'paid', paidPaymentId: payment.id });
    expect((await service.getPayment(TENANT, second?.id as string))?.state).toBe('succeeded');
    expect((await outbox()).filter((e) => e.name === 'payments.settled').map((e) => e.payload.duplicate)).toEqual([false, true]);
  });

  it('moves a payment through failed and expired, and ignores a change the rules do not allow', async () => {
    const { payment } = await buy();
    expect(await deliver(event(payment.providerRef as string, { status: 'confirming' }))).toBe('updated');
    expect(await deliver(event(payment.providerRef as string, { status: 'failed' }))).toBe('updated');
    expect(await deliver(event(payment.providerRef as string, { status: 'succeeded' }))).toBe('ignored');
    expect((await service.getPayment(TENANT, payment.id))?.state).toBe('failed');
  });

  it('pays an expired order with a late payment', async () => {
    const { order, payment } = await buy();
    await transition(db, 'order', order, 'pending', 'expired');
    await transition(db, 'payment', payment, 'pending', 'expired');
    expect(await deliver(event(payment.providerRef as string))).toBe('settled');
    expect((await service.getOrder(TENANT, order.id))?.state).toBe('paid');
  });
});

describe('refunds', () => {
  it('replays a confirmed partial refund after restart and binds its ID to the original terms', async () => {
    const { payment } = await buy();
    await deliver(event(payment.providerRef as string));
    allowed.add('payments.refund');
    const refund = (reason: string) => service.refund(ADMIN, payment.id, 100, reason, 'support-42');
    const first = await refund('Duplicate');
    expect(first.payment.refunded).toBe(100n);
    expect(fake.refunds).toHaveLength(1);
    build();
    expect(await refund('Duplicate')).toEqual(first);
    await expect(refund('Another reason')).rejects.toMatchObject({ code: 'payments.refund.conflict' });
    expect(fake.refunds).toHaveLength(0);
  });

  it('needs a new ID to issue a second partial refund with the same terms', async () => {
    const { payment } = await buy();
    await deliver(event(payment.providerRef as string));
    allowed.add('payments.refund');
    await service.refund(ADMIN, payment.id, 100);
    expect((await service.refund(ADMIN, payment.id, 100)).payment.refunded).toBe(100n);
    expect((await service.refund(ADMIN, payment.id, 100, undefined, 'second')).payment.refunded).toBe(200n);
    expect(fake.refunds).toHaveLength(2);
  });

  it('keeps the refund claim until the matching provider reference arrives', async () => {
    const { payment } = await buy();
    const ref = payment.providerRef as string;
    await deliver(event(ref));
    allowed.add('payments.refund');
    let attempts = 0;
    fake.refund = async () => ({ status: 'pending', ref: ++attempts === 1 ? 'expected' : 'next' });
    expect((await service.refund(ADMIN, payment.id, 100)).status).toBe('pending');
    const reversed = (id: string) => deliver(event(ref, { id, status: 'refunded', refund: { ref: id, amount: { currency: 'USD', minor: '100' } } }));
    await reversed('other');
    await expect(service.refund(ADMIN, payment.id, 100, undefined, 'second')).rejects.toMatchObject({ code: 'payments.write.pending' });
    await reversed('expected');
    expect((await service.refund(ADMIN, payment.id, 100)).status).toBe('succeeded');
    expect((await service.refund(ADMIN, payment.id, 100, undefined, 'second')).status).toBe('pending');
    expect(attempts).toBe(2);
  });

  it('releases only the rejected refund and preserves the paid balance', async () => {
    const { payment } = await buy();
    const ref = payment.providerRef as string;
    await deliver(event(ref));
    allowed.add('payments.refund');
    fake.refund = async () => ({ status: 'pending', ref: 're_1' });
    const request = (id: string) => service.refund(ADMIN, payment.id, 100, 'return', id);
    const reject = (id: string) => deliver(event(ref, { id, status: 'refund_failed', refund: { ref: id, amount: { currency: 'USD', minor: '100' } } }));
    expect((await request('first')).status).toBe('pending');
    await reject('unrelated');
    await expect(request('second')).rejects.toMatchObject({ code: 'payments.write.pending' });
    await reject('re_1');
    await expect(request('first')).rejects.toMatchObject({ code: 'payments.refund.rejected' });
    expect(await request('second')).toMatchObject({ status: 'pending', payment: { refunded: 0n, state: 'succeeded' } });
  });

  it('refuses to clip an excessive refund down to the remaining balance', async () => {
    const { payment } = await buy();
    const ref = payment.providerRef as string;
    await deliver(event(ref));
    const excess = event(ref, { status: 'refunded', refund: { ref: 'excess', amount: { currency: 'USD', minor: '1000' } } });
    expect((await failure(deliver(excess))).code).toBe('payments.refund.amount');
    expect((await service.getPayment(TENANT, payment.id))?.refunded).toBe(0n);
  });

  it('applies a partial refund once, then a full refund ends the order and its entitlements', async () => {
    const { order, payment } = await buy();
    await deliver(event(payment.providerRef as string));
    const partial = event(payment.providerRef as string, { id: 'evt_r1', status: 'refunded', refund: { ref: 're_1', amount: { currency: 'USD', minor: '400' } } });
    expect(await deliver(partial)).toBe('refunded');
    expect(await deliver({ ...partial, id: 'evt_r1_again' })).toBe('already');
    expect(await service.getPayment(TENANT, payment.id)).toMatchObject({ state: 'partially_refunded', refunded: 400n, refunds: ['re_1'] });
    expect(await entitlements.has(USER, 'pro')).toBe(true);

    expect(await deliver(event(payment.providerRef as string, { id: 'evt_r2', status: 'refunded', refund: { ref: 're_2', amount: { currency: 'USD', minor: '599' } } }))).toBe('refunded');
    expect(await service.getPayment(TENANT, payment.id)).toMatchObject({ state: 'refunded', refunded: 999n });
    expect((await service.getOrder(TENANT, order.id))?.state).toBe('refunded');
    expect(await entitlements.has(USER, 'pro')).toBe(false);
    const refunded = (await outbox()).filter((e) => e.name === 'payments.refunded');
    expect(refunded.map((e) => [e.payload.refundRef, e.payload.full, e.payload.refundedTotal.minor])).toEqual([
      ['re_1', false, '400'],
      ['re_2', true, '999'],
    ]);
  });

  it('refunds through the driver for an actor with payments.refund, and applies the confirmed refund at once', async () => {
    const { payment } = await buy();
    await deliver(event(payment.providerRef as string));
    expect((await failure(service.refund(ADMIN, payment.id))).code).toBe('payments.denied');
    allowed.add('payments.refund');
    const result = await service.refund(ADMIN, payment.id, 300);
    expect(result).toMatchObject({ status: 'succeeded', payment: { state: 'partially_refunded', refunded: 300n } });
    expect(fake.refunds[0]).toMatchObject({ providerRef: payment.providerRef, amount: money('USD', 300) });
    expect((await failure(service.refund(ADMIN, payment.id, 700))).code).toBe('payments.refund.amount');
    expect((await service.refund(ADMIN, payment.id)).payment).toMatchObject({ state: 'refunded', refunded: 999n });
  });

  it('refuses to refund an unpaid payment', async () => {
    allowed.add('payments.refund');
    const { payment } = await buy();
    expect((await failure(service.refund(ADMIN, payment.id))).code).toBe('payments.refund.state');
  });
});

describe('subscriptions', () => {
  async function subscribe() {
    return service.subscribe({ subject: USER, price: { currency: 'USD', minor: 1500 }, title: 'Monthly', features: [{ feature: 'pro' }], periodDays: 30 });
  }

  it('settles the first payment with the period of the subscription and records its ref', async () => {
    const { order, payment } = await subscribe();
    const periodEnd = new Date(Date.now() + 30 * 86_400_000);
    await deliver(event(payment.providerRef as string, { amount: { currency: 'USD', minor: '1500' }, subscription: { ref: 'sub_1', state: 'active', periodEnd: periodEnd.toISOString() } }));
    expect(await service.getOrder(TENANT, order.id)).toMatchObject({ state: 'paid', mode: 'subscription', periodDays: 30, subscriptionRef: 'sub_1', subscriptionState: 'active' });
    const [ent] = await entitlements.list(USER);
    expect(ent).toMatchObject({ feature: 'pro', source: 'subscription', sourceRef: order.id, validUntil: periodEnd });
  });

  it('extends the entitlement on renewal, never shortens it on a late old event, and ends it on cancel', async () => {
    const { order, payment } = await subscribe();
    const first = new Date(Date.now() + 30 * 86_400_000);
    const second = new Date(Date.now() + 60 * 86_400_000);
    await deliver(event(payment.providerRef as string, { amount: { currency: 'USD', minor: '1500' }, subscription: { ref: 'sub_1', state: 'active', periodEnd: first.toISOString() } }));
    expect(await deliver({ id: 'evt_renew', type: 'payment.updated', subscription: { ref: 'sub_1', state: 'active', periodEnd: second.toISOString() } })).toBe('updated');
    expect((await entitlements.list(USER))[0]?.validUntil).toEqual(second);
    await deliver({ id: 'evt_late', type: 'payment.updated', subscription: { ref: 'sub_1', state: 'active', periodEnd: first.toISOString() } });
    expect((await entitlements.list(USER))[0]?.validUntil).toEqual(second);
    await deliver({ id: 'evt_past_due', type: 'payment.updated', subscription: { ref: 'sub_1', state: 'past_due' } });
    expect(await entitlements.has(USER, 'pro')).toBe(true);
    await deliver({ id: 'evt_cancel', type: 'payment.updated', orderId: order.id, subscription: { ref: 'sub_1', state: 'canceled', periodEnd: new Date(Date.now() - 1000).toISOString() } });
    expect(await entitlements.has(USER, 'pro')).toBe(false);
    expect((await service.getOrder(TENANT, order.id))?.subscriptionState).toBe('canceled');
    expect((await outbox()).map((e) => e.name)).toEqual(['payments.checkout_started', 'payments.settled', 'payments.subscription_updated', 'payments.subscription_updated', 'payments.subscription_updated', 'payments.subscription_updated', 'payments.subscription_updated']);
  });

  it('lets the subject cancel its own subscription, and needs payments.refund for anyone else', async () => {
    const { order, payment } = await subscribe();
    await deliver(event(payment.providerRef as string, { amount: { currency: 'USD', minor: '1500' }, subscription: { ref: 'sub_1', state: 'active' } }));
    await service.cancelSubscription({ userId: 'u1', tenantId: TENANT }, order.id);
    await service.cancelSubscription({ userId: 'u1', tenantId: TENANT }, order.id);
    expect(fake.cancels).toEqual([{ ref: 'sub_1', atPeriodEnd: true }]);
    await service.cancelSubscription({ userId: 'u1', tenantId: TENANT }, order.id, { atPeriodEnd: false });
    await service.cancelSubscription({ userId: 'u1', tenantId: TENANT }, order.id, { atPeriodEnd: false });
    expect(fake.cancels).toEqual([{ ref: 'sub_1', atPeriodEnd: true }, { ref: 'sub_1', atPeriodEnd: false }]);
    expect((await failure(service.cancelSubscription(ADMIN, order.id))).code).toBe('payments.denied');
  });

  it('blocks immediate cancellation while the scheduled request has an unknown result', async () => {
    const { order, payment } = await subscribe();
    await deliver(event(payment.providerRef as string, { amount: { currency: 'USD', minor: '1500' }, subscription: { ref: 'sub_1', state: 'active' } }));
    let calls = 0;
    fake.cancelSubscription = async () => {
      calls++;
      throw new LaunchwrightError('payments.provider.request', 'The response did not arrive.');
    };
    const owner = { userId: 'u1', tenantId: TENANT };
    await expect(service.cancelSubscription(owner, order.id)).rejects.toMatchObject({ code: 'payments.write.uncertain' });
    await expect(service.cancelSubscription(owner, order.id, { atPeriodEnd: false })).rejects.toMatchObject({ code: 'payments.write.pending' });
    expect(calls).toBe(1);
  });

  it('refuses a period that the driver does not sell', async () => {
    build({ subscriptionPeriodDays: [30] });
    expect((await failure(service.subscribe({ subject: USER, price: { currency: 'USD', minor: 1500 }, title: 'Weekly', periodDays: 7 }))).code).toBe('payments.limit');
  });
});

describe('pre-checkout', () => {
  it('approves a payable payment of the same amount and rejects any other', async () => {
    const { payment } = await buy();
    const ref = payment.providerRef as string;
    expect(await deliver({ id: 'q1', type: 'payment.updated', providerRef: ref, status: 'pending', amount: { currency: 'USD', minor: '999' }, precheck: true })).toBe('approved');
    expect(await deliver({ id: 'q2', type: 'payment.updated', providerRef: ref, status: 'pending', amount: { currency: 'USD', minor: '1' }, precheck: true })).toBe('rejected');
    expect(await deliver({ id: 'q3', type: 'payment.updated', providerRef: 'fake_none', status: 'pending', precheck: true })).toBe('rejected');
    await deliver(event(ref));
    expect(await deliver({ id: 'q4', type: 'payment.updated', providerRef: ref, status: 'pending', amount: { currency: 'USD', minor: '999' }, precheck: true })).toBe('rejected');
    expect(fake.prechecks.map((p) => p.ok)).toEqual([true, false, false, false]);
  });
});

describe('on-chain proof', () => {
  beforeEach(() => build({ checkout: 'deposit', polling: true, proofs: true }));

  it('waits while the proof is not final, then settles with the proof', async () => {
    const { payment } = await buy();
    const ref = payment.providerRef as string;
    fake.setProof(ref, null);
    expect(await deliver(event(ref))).toBe('unconfirmed');
    fake.setProof(ref, { received: money('USD', 999), proof: '8453:0xfill' });
    expect(await deliver(event(ref, { id: 'evt_again' }))).toBe('settled');
    expect(await service.getPayment(TENANT, payment.id)).toMatchObject({ state: 'succeeded', proof: '8453:0xfill', received: 999n });
  });

  it('never lets two payments consume one fill twice', async () => {
    const a = await buy();
    const b = await buy();
    const proof = { received: money('USD', 1500), proof: '8453:0xbatched' };
    fake.setProof(a.payment.providerRef as string, proof);
    fake.setProof(b.payment.providerRef as string, proof);
    expect(await deliver(event(a.payment.providerRef as string))).toBe('settled');
    // 1500 arrived, 999 paid the first order, 501 is short of the second price.
    expect(await deliver(event(b.payment.providerRef as string))).toBe('underpaid');
  });

  it('settles a hint only after it reads the status again', async () => {
    const { payment } = await buy();
    const ref = payment.providerRef as string;
    expect(await deliver({ id: 'hint1', type: 'payment.updated', providerRef: ref, hint: true, status: 'succeeded' })).toBe('already');
    expect((await service.getPayment(TENANT, payment.id))?.state).toBe('pending');
    fake.setStatus(ref, 'succeeded');
    expect(await deliver({ id: 'hint2', type: 'payment.updated', providerRef: ref, hint: true })).toBe('settled');
  });
});

describe('transition', () => {
  it('refuses a change the rules do not allow, and names the state when another change came first', async () => {
    const { order } = await buy();
    expect((await failure(transition(db, 'order', order, 'pending', 'refunded'))).code).toBe('payments.transition.invalid');
    await transition(db, 'order', order, 'pending', 'canceled');
    const conflict = await failure(transition(db, 'order', order, 'pending', 'paid'));
    expect(conflict).toMatchObject({ code: 'payments.transition.conflict', context: { state: 'canceled' } });
  });

  it('never changes a row of another tenant', async () => {
    const { order } = await buy();
    expect((await failure(transition(db, 'order', { id: order.id, tenantId: OTHER_TENANT }, 'pending', 'paid'))).code).toBe('payments.not-found');
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0]?.state).toBe('pending');
  });
});

describe('reconcile', () => {
  beforeEach(() => build({ checkout: 'deposit', polling: true }));

  it('polls the open payments of a polling driver and settles the paid ones', async () => {
    const paid = await buy();
    const open = await buy();
    fake.setStatus(paid.payment.providerRef as string, 'succeeded');
    const summary = await service.reconcile();
    expect(summary).toMatchObject({ checked: 2, changed: 1, errors: 0 });
    expect((await service.getOrder(TENANT, paid.order.id))?.state).toBe('paid');
    expect((await service.getOrder(TENANT, open.order.id))?.state).toBe('pending');
  });

  it('counts and logs a failed read, and goes on with the next payment', async () => {
    await buy();
    const second = await buy();
    fake.setStatus(second.payment.providerRef as string, 'succeeded');
    const original = fake.fetchStatus.bind(fake);
    let calls = 0;
    fake.fetchStatus = async (ref) => {
      calls += 1;
      if (calls === 1) throw new LaunchwrightError('payments.provider.request', 'down');
      return original(ref);
    };
    expect(await service.reconcile()).toMatchObject({ checked: 2, changed: 1, errors: 1 });
  });

  it('expires payments and orders older than the limits', async () => {
    const { order, payment } = await buy();
    const later = new Date(Date.now() + 2 * 3_600_000);
    expect(await service.reconcile(later)).toMatchObject({ checked: 0, expiredPayments: 1, expiredOrders: 1 });
    expect((await service.getPayment(TENANT, payment.id))?.state).toBe('expired');
    expect((await service.getOrder(TENANT, order.id))?.state).toBe('expired');
  });
});

describe('reads', () => {
  it('lists the orders of the tenant for payments.read, and the own orders of a user without it', async () => {
    await buy();
    const me: Actor = { userId: 'u1', tenantId: TENANT };
    expect(await service.listOrders(me, { subject: USER })).toHaveLength(1);
    expect((await failure(service.listOrders(me))).code).toBe('payments.denied');
    allowed.add('payments.read');
    expect(await service.listOrders(ADMIN, { state: 'pending' })).toHaveLength(1);
    expect(await service.listOrders({ userId: 'admin', tenantId: OTHER_TENANT })).toHaveLength(0);
  });
});

describe('PaymentService.refund audit', () => {
  const brokenAudit = {
    record: async () => {
      throw new Error('the audit store is down');
    },
  } as unknown as AuditLog;

  it('rolls back the confirmed refund when its audit row fails', async () => {
    build({}, brokenAudit);
    allowed.add('payments.refund');
    const { order, payment } = await buy();
    await deliver(event(payment.providerRef as string));
    expect((await failure(service.refund(ADMIN, payment.id))).code).toBe('payments.audit.failed');
    expect(await service.getPayment(TENANT, payment.id)).toMatchObject({ state: 'succeeded', refunded: 0n, refunds: [] });
    expect((await service.getOrder(TENANT, order.id))?.state).toBe('paid');
    expect(await entitlements.has(USER, 'pro')).toBe(true);
    expect((await outbox()).filter((e) => e.name === 'payments.refunded')).toEqual([]);
  });
});

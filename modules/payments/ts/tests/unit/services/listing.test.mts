// The paged reads of the console: orders and payments with a count, and every entitlement row of a tenant.
import type { Db } from '@launchwrighthq/db';
import { createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Actor, RbacService } from '@launchwrighthq/rbac';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EntitlementService, FakePaymentDriver, PaymentManager, PaymentService, type Subject } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000bb';
const U1: Subject = { tenantId: TENANT, type: 'user', id: 'u1' };
const U2: Subject = { tenantId: TENANT, type: 'user', id: 'u2' };
const ADMIN: Actor = { userId: 'admin', tenantId: TENANT };

let db: Db;
let fake: FakePaymentDriver;
let entitlements: EntitlementService;
let service: PaymentService;
let allowed: Set<string>;

beforeEach(async () => {
  db = await createPaymentsTestDb();
  allowed = new Set(['payments.read']);
  fake = new FakePaymentDriver();
  const manager = new PaymentManager({ default: 'fake', drivers: { fake: {} } }, createContainer());
  manager.extend('fake', () => fake);
  entitlements = new EntitlementService({ db });
  const rbac = { can: async (_actor: Actor, permission: string) => allowed.has(permission) } as unknown as RbacService;
  service = new PaymentService({ db, drivers: manager, entitlements, rbac });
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

async function buy(subject: Subject, title: string) {
  return service.checkout({ subject, price: { currency: 'USD', minor: 500 }, title, features: [{ feature: 'pro' }] });
}

async function settle(providerRef: string): Promise<void> {
  const signed = fake.sign({ id: `evt_${providerRef}`, type: 'payment.updated', providerRef, status: 'succeeded', amount: { currency: 'USD', minor: '500' } });
  expect(await service.handleWebhook('fake', signed.raw, signed.headers)).toBe('settled');
}

describe('PaymentService.pageOrders', () => {
  it('gives one page newest first and the count of every match in the tenant', async () => {
    const a = await buy(U1, 'A');
    const b = await buy(U2, 'B');
    await buy({ ...U1, tenantId: OTHER_TENANT }, 'other tenant');
    await settle(a.payment.providerRef as string);

    const first = await service.pageOrders(ADMIN, { limit: 1 });
    expect(first.total).toBe(2);
    expect(first.rows.map((o) => o.title)).toEqual(['B']);
    expect((await service.pageOrders(ADMIN, { limit: 1, offset: 1 })).rows.map((o) => o.id)).toEqual([a.order.id]);
    expect(await service.pageOrders(ADMIN, { state: 'paid' })).toMatchObject({ total: 1, rows: [{ id: a.order.id }] });
    expect(await service.pageOrders(ADMIN, { state: 'pending' })).toMatchObject({ total: 1, rows: [{ id: b.order.id }] });
  });

  it('needs payments.read and a page limit of 1 to 200', async () => {
    allowed.clear();
    expect((await failure(service.pageOrders(ADMIN))).code).toBe('payments.denied');
    allowed.add('payments.read');
    expect((await failure(service.pageOrders(ADMIN, { limit: 201 }))).code).toBe('db.page.invalid');
  });
});

describe('PaymentService.pagePayments', () => {
  it('filters by state and driver, in the tenant only, and counts every match', async () => {
    const a = await buy(U1, 'A');
    await buy(U2, 'B');
    await buy({ ...U1, tenantId: OTHER_TENANT }, 'other tenant');
    await settle(a.payment.providerRef as string);

    const all = await service.pagePayments(ADMIN);
    expect(all.total).toBe(2);
    expect(all.rows.every((p) => p.tenantId === TENANT)).toBe(true);
    expect(await service.pagePayments(ADMIN, { state: 'succeeded' })).toMatchObject({ total: 1, rows: [{ id: a.payment.id }] });
    expect(await service.pagePayments(ADMIN, { driver: 'fake', limit: 1 })).toMatchObject({ total: 2, rows: [{}] });
    expect(await service.pagePayments(ADMIN, { driver: 'stripe' })).toEqual({ rows: [], total: 0 });
  });

  it('refuses an actor without payments.read', async () => {
    allowed.clear();
    expect((await failure(service.listPayments(ADMIN))).code).toBe('payments.denied');
  });
});

describe('EntitlementService.page', () => {
  it('lists active, ended and revoked rows of the tenant, newest first, by subject and feature', async () => {
    const clock = fakeClock();
    entitlements = new EntitlementService({ db, clock });
    await entitlements.grant({ subject: U1, feature: 'pro' });
    await clock.advance(1000);
    await entitlements.grant({ subject: U2, feature: 'pro' });
    await clock.advance(1000);
    await entitlements.grant({ subject: U1, feature: 'beta' });
    await clock.advance(1000);
    await entitlements.revoke({ subject: U1, feature: 'beta' });
    await clock.advance(1000);
    await entitlements.grant({ subject: { ...U1, tenantId: OTHER_TENANT }, feature: 'pro' });

    const all = await entitlements.page(TENANT);
    expect(all.total).toBe(3);
    expect(all.rows.map((e) => [e.subject.id, e.feature])).toEqual([
      ['u1', 'beta'],
      ['u2', 'pro'],
      ['u1', 'pro'],
    ]);
    expect(all.rows[0]?.revokedAt).not.toBeNull();
    const u1 = await entitlements.page(TENANT, { subject: { type: 'user', id: 'u1' }, limit: 1 });
    expect(u1.total).toBe(2);
    expect(u1.rows.map((e) => e.feature)).toEqual(['beta']);
    expect(await entitlements.page(TENANT, { feature: 'pro' })).toMatchObject({ total: 2 });
    expect((await failure(entitlements.page(TENANT, { limit: 0 }))).code).toBe('db.page.invalid');
  });
});

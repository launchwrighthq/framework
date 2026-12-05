// The account fold hook of payments on PGlite.
import type { Db } from '@launchwrighthq/db';
import { foldTwice } from '@launchwrighthq/db/testing';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOTH_SUBSCRIBED, entitlements, orders, payments, paymentsFoldHook } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const SETTLED_WEIGHT = 100;
const hook = paymentsFoldHook({ settledWeight: SETTLED_WEIGHT });

let db: Db;

beforeEach(async () => {
  db = await createPaymentsTestDb();
});

afterEach(async () => {
  await db.close();
});

interface OrderInput {
  userId: string;
  mode?: 'payment' | 'subscription';
  state?: string;
  planRef?: string | null;
  title?: string;
  subscriptionState?: string | null;
}

async function insertOrder(o: OrderInput): Promise<string> {
  const [row] = await db
    .insert(orders)
    .values({
      tenantId: TENANT,
      subjectType: 'user',
      subjectId: o.userId,
      driver: 'fake',
      amount: 999n,
      currency: 'USD',
      title: o.title ?? 'Pro',
      mode: o.mode ?? 'payment',
      state: o.state ?? 'paid',
      planRef: o.planRef ?? null,
      subscriptionState: o.subscriptionState ?? null,
    })
    .returning({ id: orders.id });
  return (row as { id: string }).id;
}

async function insertPayment(orderId: string, state: string): Promise<void> {
  await db.insert(payments).values({ tenantId: TENANT, orderId, driver: 'fake', providerRef: `ref_${orderId}`, state, amount: 999n, currency: 'USD', received: 999n });
}

describe('paymentsFoldHook', () => {
  it('refuses when both users hold a live subscription of one product', async () => {
    await insertOrder({ userId: 'a', mode: 'subscription', planRef: 'pro-monthly', subscriptionState: 'active' });
    await insertOrder({ userId: 'b', mode: 'subscription', planRef: 'pro-monthly', subscriptionState: 'trialing' });
    expect(await hook.refuse({ db, tenantId: TENANT, from: 'a', into: 'b' })).toBe(BOTH_SUBSCRIBED);
  });

  it('allows a merge when one subscription is canceled or of another product', async () => {
    await insertOrder({ userId: 'a', mode: 'subscription', planRef: 'pro-monthly', subscriptionState: 'canceled' });
    await insertOrder({ userId: 'a', mode: 'subscription', planRef: 'max-monthly', subscriptionState: 'active' });
    await insertOrder({ userId: 'b', mode: 'subscription', planRef: 'pro-monthly', subscriptionState: 'active' });
    expect(await hook.refuse({ db, tenantId: TENANT, from: 'a', into: 'b' })).toBeNull();
  });

  it('ranks a user with a settled payment by the settled weight', async () => {
    await insertPayment(await insertOrder({ userId: 'payer' }), 'succeeded');
    await insertPayment(await insertOrder({ userId: 'failed', state: 'pending' }), 'failed');
    expect(await hook.rank({ db, tenantId: TENANT, userId: 'payer' })).toBe(SETTLED_WEIGHT);
    expect(await hook.rank({ db, tenantId: TENANT, userId: 'failed' })).toBeNull();
    expect(await hook.rank({ db, tenantId: TENANT, userId: 'nobody' })).toBeNull();
  });

  it('moves the orders, their payments and the entitlements, and is safe to run twice', async () => {
    const order = await insertOrder({ userId: 'from' });
    await insertPayment(order, 'succeeded');
    await insertOrder({ userId: 'into', title: 'Max' });
    await db.insert(entitlements).values([
      { tenantId: TENANT, subjectType: 'user', subjectId: 'from', feature: 'pro', source: 'order', sourceRef: order },
      { tenantId: TENANT, subjectType: 'user', subjectId: 'into', feature: 'pro', source: 'manual' },
    ]);
    const read = async () => ({
      orders: (await db.select({ subjectId: orders.subjectId, title: orders.title }).from(orders).orderBy(asc(orders.title))).map((o) => `${o.title}:${o.subjectId}`),
      entitlements: (await db.select({ subjectId: entitlements.subjectId, source: entitlements.source }).from(entitlements).orderBy(asc(entitlements.source))).map((e) => `${e.source}:${e.subjectId}`),
      payer: (await db.select({ subjectId: orders.subjectId }).from(payments).innerJoin(orders, eq(payments.orderId, orders.id)))[0]?.subjectId,
    });
    const { once, twice } = await foldTwice(hook, { db, tenantId: TENANT, from: 'from', into: 'into', read });
    expect(once).toEqual({ orders: ['Max:into', 'Pro:into'], entitlements: ['manual:into', 'order:into'], payer: 'into' });
    expect(twice).toEqual(once);
  });
});

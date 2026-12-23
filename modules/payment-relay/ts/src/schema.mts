import { col, table } from '@launchwrighthq/db';
import { index, uniqueIndex } from 'drizzle-orm/pg-core';
import type { ProviderBinding } from './drivers/storefront-payment/contract.mts';
import type { StorefrontPlan, StorefrontProduct } from './drivers/storefront-product/contract.mts';

export const relayIdentities = table('payment-relay', 'identities', {
  id: col.text().primaryKey(),
  value: col.text(),
  version: col.integer().default(0),
});

export const relayBindings = table(
  'payment-relay',
  'bindings',
  {
    id: col.text().primaryKey(),
    connection: col.text(),
    consumer: col.text(),
    revision: col.text(),
    product: col.json<StorefrontProduct>(),
    plan: col.json<StorefrontPlan>(),
    binding: col.json<ProviderBinding>(),
    active: col.bool(),
    version: col.integer(),
  },
  (t) => [index().on(t.connection, t.consumer, t.active)],
);

export const relayCheckouts = table(
  'payment-relay',
  'checkouts',
  {
    id: col.id(),
    attempt: col.text(),
    digest: col.text(),
    tenantId: col.text(),
    consumer: col.text(),
    buyer: col.text(),
    store: col.text(),
    origin: col.text(),
    connection: col.text(),
    version: col.integer(),
    bindingId: col.text(),
    product: col.json<StorefrontProduct>(),
    plan: col.json<StorefrontPlan>(),
    planRef: col.text(),
    returnUrl: col.text(),
    externalId: col.text().nullable(),
    paymentId: col.text().nullable(),
    orderId: col.text().nullable(),
    providerRef: col.text().nullable(),
    hosted: col.text().nullable(),
    state: col.text().default('prepared'),
    createdAt: col.createdAt(),
    expires: col.timestamp(),
    pollAt: col.timestamp().nullable(),
    paidThrough: col.timestamp().nullable(),
  },
  (t) => [uniqueIndex().on(t.attempt), uniqueIndex().on(t.connection, t.providerRef), uniqueIndex().on(t.orderId), index().on(t.pollAt)],
);

export const relayOperations = table(
  'payment-relay',
  'operations',
  {
    id: col.text().primaryKey(),
    connection: col.text(),
    kind: col.text(),
    source: col.text(),
    digest: col.text(),
    state: col.text(),
    claim: col.text(),
    lease: col.timestamp(),
    result: col.json<unknown>().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [index().on(t.connection, t.state)],
);

export const relayReferences = table(
  'payment-relay',
  'references',
  {
    id: col.text().primaryKey(),
    checkoutId: col.text(),
    native: col.text(),
    kind: col.text(),
    at: col.timestamp(),
    total: col.text().nullable(),
    gross: col.text().nullable(),
    refunded: col.text().default('0'),
  },
  (t) => [index().on(t.checkoutId, t.kind)],
);

const work = () => ({
  id: col.text().primaryKey(),
  connection: col.text(),
  state: col.text().default('pending'),
  claim: col.text().nullable(),
  due: col.timestamp().nullable(),
  attempts: col.integer().default(0),
  error: col.text().nullable(),
  createdAt: col.createdAt(),
});
export const relayReceipts = table(
  'payment-relay',
  'receipts',
  {
    ...work(),
    digest: col.text(),
    raw: col.text().nullable(),
    headers: col.json<Record<string, string>>(),
  },
  (t) => [index().on(t.due)],
);
export const relayDeliveries = table(
  'payment-relay',
  'deliveries',
  {
    ...work(),
    checkoutId: col.text(),
    consumer: col.text(),
    body: col.json<Record<string, unknown>>(),
  },
  (t) => [index().on(t.due), index().on(t.checkoutId)],
);
export const relayTables = [relayIdentities, relayBindings, relayCheckouts, relayOperations, relayReferences, relayReceipts, relayDeliveries];
export type RelayCheckout = typeof relayCheckouts.$inferSelect;
export type BindingRow = typeof relayBindings.$inferSelect;
export type RelayDelivery = typeof relayDeliveries.$inferSelect;
export type Receipt = typeof relayReceipts.$inferSelect;

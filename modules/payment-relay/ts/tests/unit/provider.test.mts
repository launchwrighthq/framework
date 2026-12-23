import { auditProvider } from '@launchwrighthq/audit';
import { dbProvider } from '@launchwrighthq/db';
import { httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { PAYMENT_DRIVERS, paymentsProvider } from '@launchwrighthq/payments';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { expect, it } from 'vitest';
import { paymentRelayConfig, paymentRelayProvider, STOREFRONT_PAYMENTS, STOREFRONT_PRODUCTS } from '../../src/index.mts';

const providers = [dbProvider, rbacProvider, auditProvider, queueProvider, httpProvider, fixedSizingProvider, paymentsProvider];
const logger = jsonLogger({ write: () => undefined });
const tenantId = '0190f0f0-0000-7000-8000-0000000000aa';
const merchants = ['north', 'west'].flatMap((store) =>
  ['whop', 'stripe'].map((driver) => ({ store, driver, name: store + '_' + driver, account: (driver === 'whop' ? 'biz_' : 'acct_') + store })),
);
const drivers = Object.fromEntries(
  merchants.map(({ name, driver, account }) => [
    name,
    {
      driver,
      accountId: account,
      environment: 'sandbox',
      ...(driver === 'stripe' ? { secretKey: 'sk_test_' + name, webhookSecret: 'whsec_' + name } : { apiKey: 'key_' + name, webhookSecret: 'ws_' + name }),
    },
  ]),
);
const stores = Object.fromEntries(
  ['north', 'west'].map((store) => [store, { tenantId, host: store + '.example.test', displayName: store, linkSecret: store.repeat(10), productDriver: 'catalogue' }]),
);
const connections = Object.fromEntries(
  merchants.map(({ store, driver, name, account }) => [name, { store, driver: 'storefront-' + driver, account, endpoint: name, mode: 'active' }]),
);
const paymentRelay = { stores, connections, installation: 'example', environment: 'sandbox', policy: { version: 1, active: [] } };

it('boots two merchants of each factory without making a provider request', async () => {
  const app = createApp({
    providers: [...providers, paymentRelayProvider],
    logger,
    config: { db: { driver: 'pglite' }, payments: { default: 'north_whop', drivers }, paymentRelay },
  });
  try {
    await app.boot();
    for (const { store, name, driver } of merchants) {
      const storefront = app.get(STOREFRONT_PAYMENTS).driver(name);
      expect(storefront.name).toBe('storefront-' + driver);
      expect(storefront.payment).toBe(app.get(PAYMENT_DRIVERS).driver(name));
      expect(app.get(STOREFRONT_PRODUCTS).driver(store).describe()).toEqual({ mode: 'catalogue' });
    }
    expect(registeredSchedules().some((s) => s.name === 'payment_relay.process')).toBe(true);
  } finally {
    await app.shutdown();
  }
});
it('rejects duplicate hosts, endpoints and production fake merchants', () => {
  const first = connections.north_whop!;
  expect(paymentRelayConfig.safeParse({ ...paymentRelay, stores: { north: stores.north, west: stores.north } }).success).toBe(false);
  expect(paymentRelayConfig.safeParse({ ...paymentRelay, connections: { ...connections, other: { ...first, account: 'another' } } }).success).toBe(false);
  expect(paymentRelayConfig.safeParse({ ...paymentRelay, environment: 'production', connections: { test: { ...first, driver: 'fake' } } }).success).toBe(false);
});

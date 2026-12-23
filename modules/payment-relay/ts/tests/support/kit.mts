import type { Db } from '@launchwrighthq/db';
import { auditLog, AuditService } from '@launchwrighthq/audit';
import { createTestDb } from '@launchwrighthq/db/testing';
import { createContainer } from '@launchwrighthq/kernel';
import { PaymentManager, FakePaymentDriver, PaymentService, EntitlementService } from '@launchwrighthq/payments';
import { settlementTables } from '@launchwrighthq/payments/testing';
import type { RbacService } from '@launchwrighthq/rbac';
import { fakeClock } from '@launchwrighthq/testing';
import { paymentRelayConfig } from '../../src/config.mts';
import { FakeStorefrontPayment } from '../../src/drivers/storefront-payment/fake.mts';
import { CatalogueProductDriver } from '../../src/drivers/storefront-product/catalogue.mts';
import type { StorefrontProduct } from '../../src/drivers/storefront-product/contract.mts';
import { relayTables } from '../../src/schema.mts';
import { registerOffers } from '../../src/services/catalogue.mts';
import type { Runtime } from '../../src/services/common.mts';
import { PaymentRelay } from '../../src/services/relay.mts';

export async function kit(pool?: Db) {
  const tenantId = '0190f0f0-0000-7000-8000-0000000000aa';
  const actor = { userId: '0190f0f0-0000-7000-8000-0000000000bb', tenantId, via: 'system' as const };
  const billing = { kind: 'one_time' as const };
  const product: StorefrontProduct = { key: 'x', title: 'Product X', plans: [{ key: 'once', title: 'Standard', currency: 'USD', minor: '1200', billing }] };
  const cfg = paymentRelayConfig.parse({
    installation: 'shop',
    environment: 'sandbox',
    stores: {
      shop: { tenantId, host: 'shop.example.test', displayName: 'Shop', productDriver: 'catalogue', catalogue: [product], consumers: ['app'], linkSecret: 'a'.repeat(32) },
    },
    consumers: {
      app: {
        tenantId,
        token: 'b'.repeat(32),
        planToken: 'c'.repeat(32),
        callbackSecret: 'd'.repeat(32),
        returnUrls: ['https://app.example.test/'],
        callbackUrl: 'https://app.example.test/callback',
        products: ['x'],
        refunds: true,
      },
    },
    connections: { merchant: { store: 'shop', driver: 'fake', account: 'fake', endpoint: 'merchant', mode: 'active' } },
    policy: { version: 1, active: ['shop', 'app'].map((consumer) => ({ store: 'shop', connection: 'merchant', consumer, product: 'x', currency: 'USD', billing })) },
  });
  const clock = fakeClock('2026-12-22T10:00:00Z');
  const db = pool ?? await createTestDb([...settlementTables, ...relayTables, auditLog]);
  const fake = new FakePaymentDriver({}, { clock });
  const drivers = new PaymentManager({ default: 'merchant', drivers: { merchant: { driver: 'fake' } } }, createContainer());
  drivers.extend('fake', () => fake);
  const audit = new AuditService(db);
  const rbac = { can: async () => false } as unknown as RbacService;
  const entitlements = new EntitlementService({ db, clock });
  const payments = new PaymentService({ db, drivers, clock, entitlements, audit, rbac }, { reconcile: { maxAgeMs: 3600000, batch: 100 }, orderTtlMs: 3600000 });
  const adapter = new FakeStorefrontPayment(fake, { account: 'fake', environment: 'sandbox', installation: 'shop' });
  const products = new CatalogueProductDriver({ catalogue: [product] });
  const rt: Runtime = { cfg, db, clock, adapter: () => adapter, products: () => products, payments, rbac, audit, fetch: async () => new Response(null, { status: 503 }) };
  const relay = new PaymentRelay(rt);
  relay.bind();
  for (const consumer of ['shop', 'app']) {
    const { preview } = await registerOffers(rt, { consumer, product });
    await registerOffers(rt, { consumer, product, expected: preview });
  }
  return { rt, actor, product, relay, fake, clock, adapter, close: () => db.close() };
}

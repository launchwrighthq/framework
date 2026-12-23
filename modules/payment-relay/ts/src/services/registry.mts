import type { Db } from '@launchwrighthq/db';
import { type Container, type DriverFactory, Manager } from '@launchwrighthq/kernel';
import { PAYMENT_DRIVERS } from '@launchwrighthq/payments';
import { eq } from 'drizzle-orm';
import type { RelayConfig, RelayRoute } from '../config.mts';
import type { MerchantScope, StorefrontPayment } from '../drivers/storefront-payment/contract.mts';
import { FakeStorefrontPayment } from '../drivers/storefront-payment/fake.mts';
import { WhopStorefrontPayment } from '../drivers/storefront-payment/storefront-whop.mts';
import { StripeStorefrontPayment } from '../drivers/storefront-payment/storefront-stripe.mts';
import { relayIdentities as pins } from '../schema.mts';
import { digest, refuse, requireItem, type Runtime } from './common.mts';

export class StorefrontPaymentManager extends Manager<StorefrontPayment> {
  protected readonly kind = 'paymentRelay.connections';
  protected readonly drivers: Record<string, DriverFactory<StorefrontPayment>> = {
    'storefront-whop': (cfg, c) => new WhopStorefrontPayment(c.get(PAYMENT_DRIVERS).driver(String(cfg.alias)), cfg.scope as MerchantScope),
    'storefront-stripe': (cfg, c) => new StripeStorefrontPayment(c.get(PAYMENT_DRIVERS).driver(String(cfg.alias)), cfg.scope as MerchantScope),
    fake: (cfg, c) => new FakeStorefrontPayment(c.get(PAYMENT_DRIVERS).driver(String(cfg.alias)), cfg.scope as MerchantScope),
  };
  constructor(config: RelayConfig, c: Container) {
    const drivers = Object.fromEntries(
      Object.entries(config.connections).map(([alias, v]) => [
        alias,
        { driver: v.driver, alias, scope: { account: v.account, installation: config.installation, environment: config.environment } },
      ]),
    );
    super({ drivers, default: Object.keys(drivers)[0] ?? 'fake' }, c);
  }
}

export interface Selection {
  store?: string;
  connection?: string;
  provider?: string;
}
export function selectRoute(cfg: RelayConfig, offer: Omit<RelayRoute, 'store' | 'connection'>, scope: Selection = {}) {
  const found = cfg.policy.active.filter(
    (r) =>
      r.consumer === offer.consumer &&
      r.product === offer.product &&
      (!r.plan || r.plan === offer.plan) &&
      r.method === offer.method &&
      r.currency === offer.currency &&
      digest(r.billing) === digest(offer.billing) &&
      (!scope.store || scope.store === r.store) &&
      (!scope.connection || scope.connection === r.connection) &&
      (!scope.provider || cfg.connections[r.connection]?.driver === 'storefront-' + scope.provider),
  );
  const exact = found.filter((r) => r.plan === offer.plan);
  const candidates = exact.length ? exact : found;
  if (candidates.length > 1) refuse('route_ambiguous');
  return requireItem(candidates[0], 'route_unavailable', 409);
}

async function pin(tx: Db, id: string, value: string) {
  await tx.insert(pins).values({ id, value }).onConflictDoNothing();
  const [row] = await tx.select().from(pins).where(eq(pins.id, id));
  if (row?.value !== value) refuse('identity_conflict');
}
export async function policy(rt: Runtime, tx: Db, tenant: string, mode: 'serve' | 'stage' | 'promote' = 'serve', expected?: number) {
  const { installation, environment, policy: p } = rt.cfg;
  await pin(tx, 'installation', digest(installation, environment));
  const id = 'policy:' + tenant;
  const local = (r: RelayRoute) => rt.cfg.stores[r.store]?.tenantId === tenant;
  const value = digest(p.version, p.active.filter(local), p.staged.filter(local));
  await tx.insert(pins).values({ id, value, version: p.version }).onConflictDoNothing();
  const row = requireItem((await tx.select().from(pins).where(eq(pins.id, id)).for('update'))[0]);
  if (row.version === p.version && row.value === value) return;
  if (mode === 'serve' || p.version <= row.version || (expected !== undefined && expected !== row.version)) refuse('stale_policy');
  if (mode === 'stage') return;
  await tx.update(pins).set({ value, version: p.version }).where(eq(pins.id, id));
}
export async function pinConsumer(rt: Runtime, tx: Db, name: string, tenant: string) {
  const consumer = requireItem(rt.cfg.consumers[name]);
  if (consumer.tenantId !== tenant) refuse('identity_conflict');
  await pin(tx, 'consumer:' + name, digest(tenant, consumer.callbackUrl, rt.cfg.installation, rt.cfg.environment));
}

export async function checkMerchant(rt: Runtime, alias: string, mode: 'pin' | 'preview' = 'pin') {
  const c = requireItem(rt.cfg.connections[alias]);
  const driver = rt.adapter(alias);
  await driver.checkAccount();
  if (mode === 'pin')
    await rt.db.transaction(async (tx) => {
      await pin(tx, 'installation', digest(rt.cfg.installation, rt.cfg.environment));
      await pin(tx, 'endpoint:' + c.endpoint, alias);
      await pin(tx, 'alias:' + alias, digest(c.store, c.driver, c.account, c.endpoint, rt.cfg.stores[c.store]?.tenantId));
      await rt.payments.pinMerchant(alias, { account: c.account, environment: rt.cfg.environment }, { tx });
    });
  return driver;
}

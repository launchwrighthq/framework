import { AUDIT } from '@launchwrighthq/audit';
import { DB } from '@launchwrighthq/db';
import { safeFetch } from '@launchwrighthq/http';
import { type App, CLOCK, CONFIG, provider, safeEqual } from '@launchwrighthq/kernel';
import { PAYMENTS, type PaymentsConfig } from '@launchwrighthq/payments';
import { schedule } from '@launchwrighthq/queue';
import { definePermissions, PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type RelayConfig, paymentRelayConfig } from './config.mts';
import { PROCESS_LOCK, processJob } from './jobs/process.job.mts';
import { StorefrontProductManager } from './services/storefront-products.mts';
import { StorefrontPaymentManager } from './services/registry.mts';
import { refuse, requireItem } from './services/common.mts';
import { PaymentRelay } from './services/relay.mts';
import { PAYMENT_RELAY, STOREFRONT_PRODUCTS, STOREFRONT_PAYMENTS } from './tokens.mts';

export const paymentRelayPermissions = definePermissions('payment-relay', ['read', 'catalogue', 'routes', 'recover']);
const releases = new WeakMap<App, () => void>();
export const paymentRelayProvider = provider({
  name: 'payment-relay',
  requires: ['kernel', 'db', 'rbac', 'audit', 'payments', 'queue', 'http'],
  config: { section: 'paymentRelay', schema: paymentRelayConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<RelayConfig>('paymentRelay');
    app.get(PERMISSIONS).register(paymentRelayPermissions);
    app.singleton(
      STOREFRONT_PRODUCTS,
      (c) =>
        new StorefrontProductManager(
          {
            default: Object.keys(cfg.stores)[0] ?? 'fake',
            drivers: Object.fromEntries(Object.entries(cfg.stores).map(([id, s]) => [id, { driver: s.productDriver, catalogue: s.catalogue, consumers: s.consumers }])),
          },
          c,
        ),
    );
    app.singleton(STOREFRONT_PAYMENTS, (c) => new StorefrontPaymentManager(cfg, c));
    app.singleton(
      PAYMENT_RELAY,
      (c) =>
        new PaymentRelay({
          cfg,
          get db() {
            return c.get(DB);
          },
          clock: c.get(CLOCK),
          payments: c.get(PAYMENTS),
          get rbac() {
            return c.get(RBAC);
          },
          get audit() {
            return c.get(AUDIT);
          },
          fetch: safeFetch,
          products: (name) => c.get(STOREFRONT_PRODUCTS).driver(name),
          adapter: (name) => c.get(STOREFRONT_PAYMENTS).driver(name),
        }),
    );
    releases.set(app, schedule(PROCESS_LOCK, cfg.cron, processJob));
  },
  boot(app) {
    const config = app.get(CONFIG);
    verifyConnections(config.section<RelayConfig>('paymentRelay'), config.section<PaymentsConfig>('payments'));
    app.get(STOREFRONT_PRODUCTS).checkDrivers();
    app.get(STOREFRONT_PAYMENTS).checkDrivers();
    app.get(PAYMENT_RELAY).bind();
  },
  shutdown(app) {
    releases.get(app)?.();
    releases.delete(app);
  },
});

function verifyConnections(cfg: RelayConfig, payments: PaymentsConfig) {
  const credentials = [
    ...Object.values(cfg.consumers).flatMap((c) => [c.token, c.callbackSecret, c.planToken]),
    ...Object.values(cfg.stores).flatMap((s) => (s.previous ? [s.linkSecret, s.previous.secret] : [s.linkSecret])),
  ];
  for (const [alias, connection] of Object.entries(cfg.connections)) {
    const c = requireItem(payments.drivers[alias], 'merchant_missing', 400);
    const factory = c.driver ?? alias;
    if (connection.driver === 'storefront-stripe' || connection.driver === 'storefront-whop') {
      if (connection.driver !== 'storefront-' + String(factory) || c.accountId !== connection.account || c.environment !== cfg.environment) refuse('merchant_mismatch', 400);
    }
    const previous = c.previousWebhook as { secret?: string } | undefined;
    for (const k of [c.webhookSecret, c.secretKey, c.apiKey, previous?.secret]) {
      if (typeof k === 'string' && credentials.some((secret) => safeEqual(k, secret))) refuse('duplicate_credential', 400);
    }
  }
}

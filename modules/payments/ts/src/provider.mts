import { AUDIT } from '@launchwrighthq/audit';
import { ACCOUNT_FOLD_HOOKS, DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, LOGGER, provider } from '@launchwrighthq/kernel';
import { schedule } from '@launchwrighthq/queue';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type PaymentsConfig, paymentsConfig } from './config.mts';
import { EVENTS_RETRY_LOCK, eventsRetryJob } from './jobs/events-retry.job.mts';
import { FX_REFRESH_LOCK, fxRefreshJob } from './jobs/fx-refresh.job.mts';
import { RECONCILE_LOCK, reconcileJob } from './jobs/reconcile.job.mts';
import { paymentsPermissions } from './permissions.mts';
import { EntitlementService } from './services/entitlements.mts';
import { paymentsFoldHook } from './services/fold.mts';
import { FxService } from './services/fx.mts';
import { FxSourceManager } from './services/fx-sources.mts';
import { PaymentManager } from './services/managers.mts';
import { PaymentService } from './services/payments.mts';
import { ENTITLEMENTS, FX, FX_SOURCES, PAYMENT_DRIVERS, PAYMENT_FEE, PAYMENTS } from './tokens.mts';

/** The schedule releases of each app, called at the shutdown of that app. */
const releases = new WeakMap<App, Array<() => void>>();

/**
 * Registers the `payments.*` leaves and binds `PAYMENT_DRIVERS`, `ENTITLEMENTS` and `PAYMENTS`.
 * With `reconcile.enabled`, it schedules job `payments.reconcile` on `reconcile.cron`, and with
 * `events.store` job `payments.events.retry` on `events.cron`. It binds `FX_SOURCES` and `FX`; `boot`
 * schedules job `payments.fx.refresh` on `fx.refresh.cron` when `fx.sources` names a source. It also
 * builds the default driver and each configured driver, so a missing key fails at boot with
 * `BootError` that names `payments.drivers.<name>.<key>`.
 */
export const paymentsProvider = provider({
  name: 'payments',
  requires: ['kernel', 'db', 'rbac', 'audit', 'queue'],
  config: { section: 'payments', schema: paymentsConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<PaymentsConfig>('payments');
    app.get(PERMISSIONS).register(paymentsPermissions);
    app.singleton(PAYMENT_DRIVERS, (c) => new PaymentManager({ default: cfg.default, drivers: cfg.drivers }, c));
    app.singleton(
      ENTITLEMENTS,
      (c) =>
        new EntitlementService({
          get db() {
            return c.get(DB);
          },
          get audit() {
            return c.get(AUDIT);
          },
          get clock() {
            return c.get(CLOCK);
          },
        }),
    );
    app.singleton(
      PAYMENTS,
      (c) =>
        new PaymentService(
          {
            get db() {
              return c.get(DB);
            },
            get drivers() {
              return c.get(PAYMENT_DRIVERS);
            },
            get entitlements() {
              return c.get(ENTITLEMENTS);
            },
            get rbac() {
              return c.get(RBAC);
            },
            get audit() {
              return c.get(AUDIT);
            },
            get log() {
              return c.get(LOGGER).child({ module: 'payments' });
            },
            get fee() {
              return c.has(PAYMENT_FEE) ? c.get(PAYMENT_FEE) : undefined;
            },
            get clock() {
              return c.get(CLOCK);
            },
          },
          {
            reconcile: { maxAgeMs: cfg.reconcile.maxAgeMs, lateFillMaxAgeMs: cfg.reconcile.lateFillMaxAgeMs, batch: cfg.reconcile.batch },
            orderTtlMs: cfg.orderTtlMs,
            quotes: cfg.quotes,
            events: { store: cfg.events.store, maxAttempts: cfg.events.maxAttempts, backoffMs: cfg.events.backoffMs, batch: cfg.events.batch },
          },
        ),
    );
    const held: Array<() => void> = [];
    if (cfg.reconcile.enabled) held.push(schedule(RECONCILE_LOCK, cfg.reconcile.cron, reconcileJob));
    if (cfg.events.store) held.push(schedule(EVENTS_RETRY_LOCK, cfg.events.cron, eventsRetryJob));
    bindFx(app, cfg.fx);
    releases.set(app, held);
  },
  boot(app) {
    app.get(PAYMENT_DRIVERS).checkDrivers();
    app.get(PAYMENT_DRIVERS).checkMerchants();
    app.get(FX_SOURCES).checkDrivers();
    // After the check, so a boot that refuses its sources leaves no refresh schedule behind.
    const fx = app.get(CONFIG).section<PaymentsConfig>('payments').fx;
    if (fx.refresh.enabled && fx.sources.length > 0) releases.get(app)?.push(schedule(FX_REFRESH_LOCK, fx.refresh.cron, fxRefreshJob));
    // `auth` binds the fold hooks in its register(), so every boot() sees them.
    if (app.has(ACCOUNT_FOLD_HOOKS)) {
      const cfg = app.get(CONFIG).section<PaymentsConfig>('payments');
      app.get(ACCOUNT_FOLD_HOOKS).register(paymentsFoldHook({ settledWeight: cfg.accounts.settledWeight }));
    }
  },
  shutdown(app) {
    for (const release of releases.get(app) ?? []) release();
    releases.delete(app);
  },
});

/** Binds `FX_SOURCES` and `FX`. */
function bindFx(app: App, cfg: PaymentsConfig['fx']): void {
  app.singleton(FX_SOURCES, (c) => new FxSourceManager({ sources: cfg.sources, drivers: cfg.drivers }, c));
  app.singleton(
    FX,
    (c) =>
      new FxService(
        {
          get db() {
            return c.get(DB);
          },
          get sources() {
            return c.get(FX_SOURCES);
          },
          get clock() {
            return c.get(CLOCK);
          },
          get log() {
            return c.get(LOGGER).child({ module: 'payments' });
          },
        },
        { fixed: cfg.fixed, ...(cfg.currencies ? { currencies: cfg.currencies } : {}) },
      ),
  );
}

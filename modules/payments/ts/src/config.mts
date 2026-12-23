import { z } from '@launchwrighthq/kernel';
import { positiveDecimal } from './drivers/fx/contract.mts';
import { FX_BASE, findFxCurrency } from './services/fx-currencies.mts';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Config section `payments`.
 * - `default`: the driver of a checkout that names none.
 * - `drivers.<name>`: the config of each driver. Only a driver named here or in `default` takes
 *   checkouts and webhooks.
 * - `reconcile`: the poller of `needsPolling` drivers (job `payments.reconcile`, leader lock).
 * - `orderTtlMs`: a pending order expires after this time. A late payment still pays it.
 * - `webhookBodyLimit`: the largest webhook body.
 */
export const paymentsConfig = z.strictObject({
  default: z.string().min(1).default('fake'),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  reconcile: z
    .strictObject({
      enabled: z.boolean().default(true),
      /** A cron in UTC, 5 fields or 6 with seconds first. */
      cron: z.string().min(1).default('* * * * *'),
      /** Open payments older than this are not polled, and they expire. */
      maxAgeMs: z.number().int().positive().default(48 * HOUR_MS),
      /**
       * A `failed` or `expired` payment of a deposit-address driver is polled for a late fill until
       * this time after its last change (`updated_at`).
       */
      lateFillMaxAgeMs: z.number().int().positive().default(48 * HOUR_MS),
      /** The most open payments that one run reads, and the most closed payments too. */
      batch: z.number().int().positive().default(100),
    })
    .default({ enabled: true, cron: '* * * * *', maxAgeMs: 48 * HOUR_MS, lateFillMaxAgeMs: 48 * HOUR_MS, batch: 100 }),
  orderTtlMs: z.number().int().positive().default(48 * HOUR_MS),
  /**
   * `PaymentService.retry`: an open payment of the same method younger than `reuseMs` is given
   * back instead of a new quote, and an order takes at most `perOrderPerHour` new quotes an hour.
   */
  quotes: z
    .strictObject({
      reuseMs: z.number().int().min(0).default(25 * 60_000),
      perOrderPerHour: z.number().int().positive().default(10),
    })
    .default({ reuseMs: 25 * 60_000, perOrderPerHour: 10 }),
  /**
   * Stored provider events. With `store`, each checked webhook event is a row of `payments_events`.
   * An event that waits for its payment (a refund or a renewal before the settlement) answers 200,
   * and job `payments.events.retry` applies it again after `backoffMs` (the last value repeats),
   * up to `maxAttempts`. Without `store`, such an event answers 409 `payments.not_settled`.
   */
  events: z
    .strictObject({
      store: z.boolean().default(false),
      cron: z.string().min(1).default('* * * * *'),
      maxAttempts: z.number().int().positive().default(12),
      backoffMs: z.array(z.number().int().positive()).min(1).default([60_000, 300_000, 900_000, 3_600_000]),
      batch: z.number().int().positive().default(100),
    })
    .default({ store: false, cron: '* * * * *', maxAttempts: 12, backoffMs: [60_000, 300_000, 900_000, 3_600_000], batch: 100 }),
  webhookBodyLimit: z.union([z.number().int().positive(), z.string().min(1)]).default('256kb'),
  /**
   * Exchange rates against USD (`FxService`). `sources` are fx drivers in the order they are asked:
   * a currency goes to the first source that prices it, and to the next one when that call fails.
   * Empty: no refresh, and each conversion reads the stored rates only. `drivers.<name>` is the
   * config of each source. Job `payments.fx.refresh` runs on `refresh.cron` under a leader lock.
   * `currencies` limits the refresh to some codes of `FX_CURRENCIES`. `fixed` holds USD for one unit
   * of a currency that has no market rate, as a decimal, for example `{ XTR: '0.013' }`.
   */
  fx: z
    .strictObject({
      sources: z.array(z.string().min(1)).default([]),
      drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
      refresh: z
        .strictObject({
          enabled: z.boolean().default(true),
          cron: z.string().min(1).default('0 * * * *'),
        })
        .default({ enabled: true, cron: '0 * * * *' }),
      currencies: z
        .array(z.string().refine((code) => findFxCurrency(code) !== undefined && code !== FX_BASE, 'is not a code of FX_CURRENCIES other than USD'))
        .optional(),
      fixed: z
        .record(
          z
            .string()
            .regex(/^[A-Z]{3}$/, 'is not an upper case code of three letters')
            .refine((code) => findFxCurrency(code) === undefined, 'has a market rate, so it takes no fixed rate'),
          z.string().refine(positiveDecimal, 'is not a decimal above zero'),
        )
        .default({}),
    })
    .default({ sources: [], drivers: {}, refresh: { enabled: true, cron: '0 * * * *' }, fixed: {} }),
  /**
   * The account fold hook. When two users merge, a user with a settled payment
   * adds `settledWeight` to its keeper weight. `0` gives no weight.
   */
  accounts: z
    .strictObject({
      settledWeight: z.number().int().min(0).default(100),
    })
    .default({ settledWeight: 100 }),
});
export type PaymentsConfig = z.infer<typeof paymentsConfig>;

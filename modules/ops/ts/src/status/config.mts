import { z } from '@launchwrighthq/kernel';

/**
 * Config section `opsStatus`: the status app of the `status` submodule.
 * The bot token is a reference into the `secrets` store, never a value in config.
 */
export const opsStatusConfig = z.object({
  /** The Telegram chat that gets the status message: a numeric id or `@channelname`. */
  chatId: z.union([z.string().min(1), z.number().int()]).transform(String),
  /** Where the bot token is: the secret key, and the secrets driver (default: the default driver). */
  botToken: z.object({ secret: z.string().min(1), driver: z.string().min(1).optional() }),
  /** When the job runs: a cron in UTC (5 fields, or 6 with seconds first). Default every 5 minutes. */
  cron: z.string().min(1).default('*/5 * * * *'),
  /** The first line of the status message. */
  title: z.string().min(1).default('Supplier status'),
  /** The suppliers in the message. Default: every name under `ops.status.drivers`. */
  suppliers: z.array(z.string().min(1)).optional(),
  /** A balance floor per supplier, in major units of the balance currency. Crossing it sends an alert. */
  thresholds: z.record(z.string(), z.number().nonnegative()).default({}),
  /** No second alert for the same supplier and state within this window. Default one hour. */
  alertWindowMs: z.number().int().positive().default(3_600_000),
  /** The longest wait for a 429 `retry_after` inside one run. A longer wait fails the run, and the job retries. */
  maxRetryWaitMs: z.number().int().nonnegative().default(30_000),
});
export type OpsStatusConfig = z.infer<typeof opsStatusConfig>;

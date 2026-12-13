import { messageOf, z } from '@launchwrighthq/kernel';
import { SEVERITIES } from '../drivers/alerts/contract.mts';

/** Where a secret is: the secret key, and the secrets driver (default: the default driver). */
const secretRef = z.strictObject({ secret: z.string().min(1), driver: z.string().min(1).optional() });

/** A RegExp, or a string that is the source of one. A string that does not compile fails boot. */
const pattern = z.union([z.instanceof(RegExp), z.string().min(1)]).transform((p, ctx) => {
  if (p instanceof RegExp) return p;
  try {
    return new RegExp(p);
  } catch (cause) {
    ctx.addIssue({ code: 'custom', message: `"${p}" is not a valid regular expression: ${messageOf(cause)}` });
    return z.NEVER;
  }
});

/** A label value to match: a string is the exact value, a RegExp a pattern. */
const labelMatch = z.union([z.instanceof(RegExp), z.string()]);

/**
 * One rule. The match fields all must match; a rule without match fields matches every event.
 * `key` is a glob where `*` matches any text. `from` and `subject` match mail only. The first
 * rule that matches sets the severity, adds labels or drops the event.
 */
export const statusRule = z
  .strictObject({
    source: z.string().min(1).optional(),
    key: z.string().min(1).optional(),
    labels: z.record(z.string(), labelMatch).optional(),
    from: pattern.optional(),
    subject: pattern.optional(),
    severity: z.enum(SEVERITIES).optional(),
    addLabels: z.record(z.string(), z.string()).optional(),
    drop: z.boolean().optional(),
  })
  .refine((r) => r.severity !== undefined || r.addLabels !== undefined || r.drop === true, {
    message: 'a rule needs severity, addLabels or drop: true',
  });
export type StatusRule = z.infer<typeof statusRule>;

/** An IANA time zone that this runtime knows. An unknown zone fails boot. */
const timeZone = z.string().min(1).transform((zone, ctx) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch (cause) {
    ctx.addIssue({ code: 'custom', message: `"${zone}" is not an IANA time zone: ${messageOf(cause)}` });
    return z.NEVER;
  }
});

const uptimeTarget = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/i),
  url: z.url(),
  /** The HTTP status that counts as up. */
  expect: z.number().int().min(100).max(599).default(200),
  /** A text that the body must hold. */
  body: z.string().min(1).optional(),
  /** The failed minutes in a row, from the Worker and the app both, before the target is down. */
  confirmations: z.number().int().min(1).default(2),
});

/**
 * Config section `opsStatus`: the status app of the `status` submodule.
 * Secrets are references into the `secrets` store, never values in config.
 */
export const opsStatusConfig = z.object({
  /** The home chat: the status message and every event. A numeric id or `@channelname`. */
  chatId: z.union([z.string().min(1), z.number().int()]).transform(String),
  botToken: secretRef,
  /** When the job runs: a cron in UTC (5 fields, or 6 with seconds first). Default every 5 minutes. */
  cron: z.string().min(1).default('*/5 * * * *'),
  /** The first line of the status message. */
  title: z.string().min(1).default('Supplier status'),
  /** The suppliers in the message. Default: every name under `ops.status.drivers`. */
  suppliers: z.array(z.string().min(1)).optional(),
  /** A balance floor per supplier, in major units of the balance currency. Crossing it sends an alert. */
  thresholds: z.record(z.string(), z.number().nonnegative()).default({}),
  /** No second alert for the same key and severity within this window. Default one hour. */
  alertWindowMs: z.number().int().positive().default(3_600_000),
  /** The longest wait for a 429 `retry_after` inside one run. A longer wait fails the run, and the job retries. */
  maxRetryWaitMs: z.number().int().nonnegative().default(30_000),
  /** The Telegram user ids that may change chat state, mutes and runs. When set, at least one. */
  owners: z.array(z.number().int().positive()).min(1).optional(),
  /** The IANA time zone of quiet hours. */
  timezone: timeZone.default('UTC'),
  /** The routing rules, in order. The first match wins. */
  rules: z.array(statusRule).default([]),
  /** Builds probe accounts from the supplier drivers that the project config already sets. */
  discover: z.boolean().default(true),
  /** Account names not to probe. */
  skip: z.array(z.string().min(1)).default([]),
  uptime: z
    .strictObject({
      targets: z
        .array(uptimeTarget)
        .refine((ts) => new Set(ts.map((t) => t.name)).size === ts.length, { message: 'two targets have one name' })
        .default([]),
      /** No Worker batch for this long raises `uptime.edge.silent`. */
      silentMs: z.number().int().positive().default(300_000),
    })
    .prefault({}),
  mail: z
    .strictObject({
      /** The alert address that Email Routing sends to the Worker. */
      address: z.email().optional(),
      /** The first mail time that a pull reads, as an ISO date or date-time. */
      since: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
      /** A pull driver of kind `inbox` and its config. */
      inbox: z.looseObject({ driver: z.string().min(1) }).optional(),
    })
    .prefault({}),
  alertmanager: z
    .strictObject({
      /** No `Watchdog` alert for this long raises `alertmanager.watchdog.silent`. */
      watchdogMs: z.number().int().positive().default(600_000),
      /** The bearer token of the Alertmanager `webhook` receiver. */
      token: secretRef,
    })
    .optional(),
  edge: z
    .strictObject({
      /** The key of the `Lw-Signature` of each Worker post. */
      secret: secretRef,
    })
    .optional(),
  /** The public base URL of the status app. The edge Worker posts to it and checks its `/health`. */
  appUrl: z.url().optional(),
  /**
   * How the status bot takes its updates. `polling` polls under a leader lock; with more than one
   * replica, set `webhook` and serve the telegram webhook route in the status app.
   */
  transport: z.enum(['polling', 'webhook']).default('polling'),
  /** The query of the error lines of /errors, in the language of the log sink. `status:error` for Datadog. */
  errorsQuery: z.string().default('level:error'),
  /** Days that a row of `ops_status_event` stays. A daily job deletes older rows. */
  retentionDays: z.number().int().positive().default(30),
});
export type OpsStatusConfig = z.infer<typeof opsStatusConfig>;

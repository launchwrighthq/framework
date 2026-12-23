import { z } from '@launchwrighthq/kernel';
import { SECRET_PREFIX } from './services/signature.mts';

/**
 * Config section `webhooks`.
 * - `maxAttempts`: the attempts of one delivery. After the last failed attempt, the delivery is `failed`.
 * - `retry.scheduleMs`: a fixed retry list. See `webhookRetry`.
 * - `failingAfter`: the consecutive failed attempts after which an endpoint is marked `failing`.
 * - `timeoutMs`: the longest wait for the answer of one attempt.
 * - `backoff`: the retry delay when the answer has no `Retry-After`:
 *   `min(maxMs, baseMs * 2^(attempt - 1)) * random(0.5, 1.0)`.
 * - `allowHttp`: a development flag. True allows `http:` endpoint URLs. Private hosts stay refused.
 * - `retentionDays`: the job `webhooks.prune` deletes delivered rows older than this.
 * - `pruneCron`: the cron of `webhooks.prune`, in UTC.
 * - `disableOn`: HTTP statuses that turn the endpoint off at once, for example `[410]`.
 * - `autoDisable`: true turns the endpoint off when a delivery fails its last attempt.
 * - `disableReasons`: the product name of a reason that the service writes to `disabled_reason`,
 *   by the reason of the module: `failures` or `status_<code>`. Absent: the reason of the module.
 * - `signer`: the wire format of each attempt: the header names, the signed content and the body.
 * - `secretPrefix`: the prefix of each signing secret that the service makes.
 * - `inactive`: what an attempt does for an endpoint that is off or that the gate refuses:
 *   `fail` ends the delivery, `hold` runs the attempt again after `holdMs`.
 * - `holdMs`: the wait of a held attempt (`inactive: 'hold'`, a resolver or a gate that throws).
 */
export const webhookSigner = z
  .strictObject({
    /** The signature header, for example `Lw-Signature`. Its value is `t=<unix seconds>,<version>=<hex HMAC>`. */
    header: z.string().min(1).default('Lw-Signature'),
    version: z.string().regex(/^v[0-9]+$/).default('v2'),
    /** What the HMAC covers: `t.id.body` is `<t>.<delivery id>.<body>`, `t.body` is `<t>.<body>`. */
    content: z.enum(['t.id.body', 't.body']).default('t.id.body'),
    eventHeader: z.string().min(1).default('Lw-Event'),
    deliveryHeader: z.string().min(1).default('Lw-Delivery'),
    userAgent: z.string().min(1).default('Launchwright-Webhooks/1'),
    /**
     * The field names of the JSON body, in this order: `id`, `type`, `delivery`, `createdAt`,
     * `data`. Null leaves a field out. `delivery` holds the delivery id. A null `data` puts the
     * fields of the payload object at the root, before the envelope fields, which win on a clash.
     * With every field null, the body is the payload object alone.
     */
    envelope: z
      .strictObject({
        id: z.string().min(1).nullable().default('id'),
        type: z.string().min(1).nullable().default('type'),
        delivery: z.string().min(1).nullable().default(null),
        createdAt: z.string().min(1).nullable().default('created_at'),
        data: z.string().min(1).nullable().default('data'),
      })
      .prefault({}),
  })
  .prefault({});
export type WebhookSigner = z.infer<typeof webhookSigner>;

const DEFAULT_LIMIT = 50;

/** A reason that the service writes when it turns an endpoint off. */
const MODULE_REASON = /^(failures|status_[1-5][0-9]{2})$/;

/**
 * `scheduleMs`: the due time of each attempt, in milliseconds after the delivery is created or
 * resent, for example `[0, 60_000, 300_000]`. Its length replaces `maxAttempts`, and it replaces
 * `backoff` and `Retry-After`. Absent: the backoff.
 */
export const webhookRetry = z
  .strictObject({
    /** Which failed attempts retry: `transient` (no answer, 408, 425, 429, 5xx) or `any` failure. */
    on: z.enum(['transient', 'any']).default('transient'),
    scheduleMs: z
      .array(z.number().int().min(0))
      .min(1)
      .max(50)
      .refine((list) => list.every((ms, i) => i === 0 || ms >= (list[i - 1] ?? 0)), 'The delays of retry.scheduleMs must not go down')
      .optional(),
  })
  .prefault({});

export const webhooksConfig = z.strictObject({
  maxAttempts: z.number().int().min(1).max(50).default(8),
  failingAfter: z.number().int().min(1).default(5),
  timeoutMs: z.number().int().min(100).max(60_000).default(10_000),
  /** The longest wait that a `Retry-After` header can ask for. A longer wait is cut to it. */
  retryAfterCapMs: z.number().int().positive().default(86_400_000),
  /** The page of a list call that names no limit. */
  defaultLimit: z.number().int().min(1).default(DEFAULT_LIMIT),
  backoff: z
    .strictObject({
      baseMs: z.number().int().positive().default(30_000),
      maxMs: z.number().int().positive().default(21_600_000),
    })
    .prefault({}),
  allowHttp: z.boolean().default(false),
  retentionDays: z.number().int().min(1).default(30),
  pruneCron: z.string().min(1).default('23 * * * *'),
  disableOn: z.array(z.number().int().min(100).max(599)).default([]),
  autoDisable: z.boolean().default(false),
  disableReasons: z.record(z.string().regex(MODULE_REASON, 'A key is failures or status_<code>'), z.string().min(1).max(64)).default({}),
  retry: webhookRetry,
  signer: webhookSigner,
  secretPrefix: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, 'A prefix is 1 to 32 letters, digits, "_" or "-"').default(SECRET_PREFIX),
  inactive: z.enum(['fail', 'hold']).default('fail'),
  holdMs: z.number().int().min(1_000).max(86_400_000).default(60_000),
});
export type WebhooksConfig = z.infer<typeof webhooksConfig>;

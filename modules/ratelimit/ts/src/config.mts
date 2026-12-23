import { parseRate } from '@launchwrighthq/http';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { Algorithm } from './services/algorithm.mts';

const UNITS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  sec: 1_000,
  second: 1_000,
  m: 60_000,
  min: 60_000,
  minute: 60_000,
  h: 3_600_000,
  hour: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
};

/** Parses a window such as `1s`, `1m`, `15m`, `1h`, `1d` or `500ms`, or takes a number of milliseconds. */
export function parseWindow(value: string | number): number {
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value > 0) return value;
  } else {
    const m = /^\s*([1-9][0-9]*)\s*([a-z]+)\s*$/.exec(value);
    const unit = m?.[2] === undefined ? undefined : UNITS[m[2]];
    if (m !== null && unit !== undefined) return Number(m[1]) * unit;
  }
  throw new LaunchwrightError('ratelimit.window.invalid', `"${String(value)}" is not a window. Use a count and a unit, for example 1m or 15m.`, {
    context: { value },
  });
}

/** A function that gives the bucket key part of a subject. */
export type KeyFn = (subject: Readonly<Record<string, string | undefined>>) => string;

/** A function that gives the dynamic config key of the limit for a subject. Undefined keeps the configured limit. */
export type LimitKeyFn = (subject: Readonly<Record<string, string | undefined>>) => string | undefined;

const windowSchema = z.union([z.string(), z.number()]).superRefine((v, ctx) => {
  try {
    parseWindow(v);
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    ctx.addIssue({ code: 'custom', message: err.message });
  }
});

const policyObject = z
  .strictObject({
    /** Takes per window. For a token bucket: the refill per window. */
    limit: z.number().int().positive(),
    /** The window, for example `1m`. */
    window: windowSchema,
    /** `fixed-window` (default), `sliding-window` or `token-bucket`. */
    algorithm: z.enum(['fixed-window', 'sliding-window', 'token-bucket']).default('fixed-window'),
    /** The bucket size of a token bucket: the most takes at once. Default: `limit`. */
    burst: z.number().int().positive().optional(),
    /** The subject fields of the key (`ip`, `user`, `tenant`, `api-key`, `bot`, or any field), or a function. */
    by: z.union([z.array(z.string().min(1)).min(1), z.custom<KeyFn>((v) => typeof v === 'function', 'must be a list of fields or a function')]).default(['ip']),
    /** What a store outage gives: `allow` or `deny`. Default: `deny` for `auth.*` policies, else `allow`. */
    onStoreError: z.enum(['allow', 'deny']).optional(),
    /** The store of this policy. Default: `ratelimit.store`. */
    store: z.string().min(1).optional(),
    /**
     * A subject without a `by` field: `throw` gives `ratelimit.subject.missing`, `skip` passes the
     * take without a count. Subjects without the field never share one bucket.
     */
    onMissing: z.enum(['throw', 'skip']).default('throw'),
    /** Keys the bucket by the SHA-256 of the subject part, so no address or email sits in the store. */
    hash: z.boolean().default(false),
    /** `first-hit`: a fixed window starts at the first take of the bucket. Default: `clock`. */
    anchor: z.enum(['clock', 'first-hit']).default('clock'),
    /**
     * The limit and the window from keys of dynamic config (the `config` module), read on each
     * take. A value outside the clamps is clamped. By default config may only tighten the policy:
     * `maxLimit` is `limit` and `minWindow` is `window`. `limit` may be a function of the subject
     * that gives the key, so one policy and one bucket serve subjects with different limits.
     * With `minLimit: 0`, a value of 0 closes the policy: each take is refused before the store.
     */
    dynamic: z
      .strictObject({
        limit: z.union([z.string().min(1), z.custom<LimitKeyFn>((v) => typeof v === 'function', 'must be a config key or a function')]).optional(),
        window: z.string().min(1).optional(),
        minLimit: z.number().int().nonnegative().default(1),
        maxLimit: z.number().int().positive().optional(),
        minWindow: windowSchema.optional(),
        maxWindow: windowSchema.optional(),
      })
      .optional(),
  })
  .superRefine((p, ctx) => {
    if (p.burst !== undefined && p.algorithm !== 'token-bucket') {
      ctx.addIssue({ code: 'custom', path: ['burst'], message: 'burst needs algorithm token-bucket' });
    }
    if (p.anchor === 'first-hit' && p.algorithm !== 'fixed-window') {
      ctx.addIssue({ code: 'custom', path: ['anchor'], message: 'anchor first-hit needs algorithm fixed-window' });
    }
    if (p.dynamic !== undefined && p.dynamic.limit === undefined && p.dynamic.window === undefined) {
      ctx.addIssue({ code: 'custom', path: ['dynamic'], message: 'dynamic needs a limit or a window key' });
    }
  });

/** A policy: an object, or a rate such as `5/min` (a fixed window keyed by `ip`). */
const policySchema = z.union([
  z.string().transform((spec, ctx) => {
    try {
      const rate = parseRate(spec);
      return { limit: rate.limit, window: rate.windowMs, algorithm: 'fixed-window' as const, by: ['ip'], onMissing: 'throw' as const, hash: false, anchor: 'clock' as const };
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
      ctx.addIssue({ code: 'custom', message: err.message });
      return z.NEVER;
    }
  }),
  policyObject,
]);

/** A policy name: lower case words with dots or dashes, for example `auth.sign-in`. */
const policyName = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/, 'must be lower case letters, digits, dots and dashes');

/**
 * A quota: a count per subject and local day. `limit` is a
 * number or a key of dynamic config. A `{name}` part of the key comes from the `vars` of a reserve.
 * `parent` names a quota that each reserve also holds in. `holdSeconds`: the sweep releases a
 * hold with no commit or release after this time.
 */
const quotaSchema = z.strictObject({
  window: z.literal('day'),
  limit: z.union([z.number().int().nonnegative(), z.strictObject({ config: z.string().min(1) })]),
  parent: policyName.optional(),
  holdSeconds: z.number().int().positive().default(3_600),
});
export type QuotaConfig = z.infer<typeof quotaSchema>;

/**
 * Config section `ratelimit`.
 * - `store`: the default store driver: `memory`, `redis`, `database`, `cache` or `fake`. Default
 *   `database` when the `db` provider is bound, else `memory` (`storeDefault`). A deployed env refuses `memory`.
 * - `drivers.<name>`: the config of each store.
 * - `policies.<name>`: the named policies.
 * - `quotas.<name>`: the daily quotas on the Postgres tables.
 * - `logIntervalMs`: the shortest time between two store outage lines.
 * - `sweep`: the cron and the batch of the `ratelimit.sweep` job of the `database` store and the
 *   quotas. `quotaDays`: the days a past quota window and its settled holds stay.
 */
export const ratelimitConfig = z.strictObject({
  store: z.string().min(1).optional(),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  policies: z.record(policyName, policySchema).default({}),
  quotas: z.record(policyName, quotaSchema).default({}),
  logIntervalMs: z.number().int().positive().default(60_000),
  sweep: z
    .strictObject({
      enabled: z.boolean().default(true),
      cron: z.string().min(1).default('*/10 * * * *'),
      batch: z.number().int().positive().default(1_000),
      quotaDays: z.number().int().positive().default(30),
    })
    .prefault({}),
});
export type RatelimitConfig = z.infer<typeof ratelimitConfig>;

/** The default store: `ratelimit.store`, else `database` when `db` is bound, else `memory`. */
export function storeDefault(cfg: Pick<RatelimitConfig, 'store'>, hasDb: boolean): string {
  return cfg.store ?? (hasDb ? 'database' : 'memory');
}

/** `cfg` with `store` set to its default (`storeDefault`). */
export function withStoreDefault(cfg: RatelimitConfig, hasDb: boolean): RatelimitConfig & { store: string } {
  return { ...cfg, store: storeDefault(cfg, hasDb) };
}
export type PolicyConfig = z.infer<typeof policySchema>;

/** A policy after its defaults apply. */
export interface Policy {
  readonly name: string;
  readonly algorithm: Algorithm;
  readonly limit: number;
  readonly windowMs: number;
  /** The bucket size: `burst` for a token bucket, else `limit`. */
  readonly capacity: number;
  readonly by: readonly string[] | KeyFn;
  readonly onStoreError: 'allow' | 'deny';
  /** The store driver name. */
  readonly store: string;
  readonly onMissing: 'throw' | 'skip';
  readonly hash: boolean;
  readonly anchor: 'clock' | 'first-hit';
  /** The dynamic config keys and the clamps, with the defaults applied. */
  readonly dynamic?: DynamicLimits;
}

/** The dynamic config keys of a policy and the clamps of their values. */
export interface DynamicLimits {
  /** The config key of the limit, or a function that gives it for a subject. */
  readonly limitKey?: string | LimitKeyFn;
  readonly windowKey?: string;
  readonly minLimit: number;
  readonly maxLimit: number;
  readonly minWindowMs: number;
  readonly maxWindowMs: number;
}

/** The default `onStoreError` of a policy: `deny` for the sign-in policies of `auth`, else `allow`. */
export function defaultOnStoreError(name: string): 'allow' | 'deny' {
  return name.startsWith('auth.') ? 'deny' : 'allow';
}

/** Applies the defaults to one policy of the config. */
export function normalizePolicy(name: string, p: PolicyConfig, defaultStore: string): Policy {
  const windowMs = parseWindow(p.window);
  const algorithm = p.algorithm;
  const burst = 'burst' in p ? p.burst : undefined;
  return {
    name,
    algorithm,
    limit: p.limit,
    windowMs,
    capacity: algorithm === 'token-bucket' ? (burst ?? p.limit) : p.limit,
    by: p.by,
    onStoreError: ('onStoreError' in p ? p.onStoreError : undefined) ?? defaultOnStoreError(name),
    store: ('store' in p ? p.store : undefined) ?? defaultStore,
    onMissing: p.onMissing,
    hash: p.hash,
    anchor: p.anchor,
    ...('dynamic' in p && p.dynamic !== undefined
      ? {
          dynamic: {
            ...(p.dynamic.limit !== undefined ? { limitKey: p.dynamic.limit } : {}),
            ...(p.dynamic.window !== undefined ? { windowKey: p.dynamic.window } : {}),
            minLimit: p.dynamic.minLimit,
            maxLimit: p.dynamic.maxLimit ?? p.limit,
            minWindowMs: p.dynamic.minWindow === undefined ? windowMs : parseWindow(p.dynamic.minWindow),
            maxWindowMs: p.dynamic.maxWindow === undefined ? Number.MAX_SAFE_INTEGER : parseWindow(p.dynamic.maxWindow),
          },
        }
      : {}),
  };
}

// Rate limits of sign-in attempts. With the `ratelimit` module they count in its
// shared store, else in the `cache` module. A store outage lets the attempt pass, unless config
// `auth.limits.failClosed` is true: then the attempt is refused.
import type { CacheManager } from '@launchwrighthq/cache';
import { parseRate, type RatePolicies } from '@launchwrighthq/http';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { sha256Hex } from './crypto.mts';
import { authError } from './errors.mts';

/** A rate such as `5/15m`, checked when the config is parsed. */
export const rateSpec = z.string().refine(
  (v) => {
    try {
      parseRate(v);
      return true;
    } catch (err) {
      if (err instanceof LaunchwrightError) return false;
      throw err;
    }
  },
  { message: 'must be a rate such as 5/15m' },
);

/**
 * Counts one hit of `key` in a fixed window and throws `HttpError(429, 'auth.rate.limited')` over
 * the limit. With `failClosed`, a cache outage throws `HttpError(503, 'auth.rate.unavailable')`.
 * The cache key holds a hash of `key`, never the email or the address itself.
 */
export async function hitLimit(cache: CacheManager, tenantId: string, bucket: string, rate: string, key: string, now: number, failClosed = false): Promise<void> {
  const { limit, windowMs } = parseRate(rate);
  const window = Math.floor(now / windowMs);
  const count = await cache.incr(`auth:rate:${bucket}:${tenantId}:${sha256Hex(key).slice(0, 32)}:${window}`, 1, windowMs);
  if (count === null && failClosed) throw unavailable();
  if (count !== null && count > limit) {
    const retry = Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000));
    throw authError(429, 'auth.rate.limited', 'Too many attempts. Try again later', { headers: { 'retry-after': String(retry) } });
  }
}

/** The answer while the rate store is down and `auth.limits.failClosed` is true. */
function unavailable(): Error {
  return authError(503, 'auth.rate.unavailable', 'Sign-in is not available now. Try again later', { headers: { 'retry-after': '30' } });
}

/**
 * The named policies of a bucket such as `password.email`, in order: `auth.password.email`, then
 * `auth.sign-in.email`. The first that `policies` has wins.
 */
export function policyNames(bucket: string): string[] {
  const dim = bucket.slice(bucket.lastIndexOf('.') + 1);
  return [`auth.${bucket}`, `auth.sign-in.${dim}`];
}

/**
 * Counts one hit of `key` in bucket `bucket`. With the `ratelimit` module (`RATE_POLICIES` of
 * `http`), a policy of `policyNames(bucket)` decides, else the built-in policy `auth:<bucket>:<rate>`
 * in the default `ratelimit` store. A store outage answers by `onStoreError`: `deny` (429) when
 * `failClosed`. The subject holds a hash of `key` under the bucket
 * dimension (`email`, `ip`, `user`), a hash of `ip`, and `tenant`, never the email or the address
 * itself. The hash of an email holds the tenant, so a policy keyed by `email` alone counts one address
 * per tenant. An IP counts over all tenants. Without the `ratelimit` module, `hitLimit` counts `rate` in the cache.
 */
export async function limitAttempt(
  deps: { cache: () => CacheManager; policies?: (() => RatePolicies | undefined) | undefined; config: { limits: { failClosed: boolean } } },
  req: { tenantId: string; ip?: string | undefined },
  bucket: string,
  rate: string,
  key: string,
  now: number,
): Promise<void> {
  const { failClosed } = deps.config.limits;
  const policies = deps.policies?.();
  const name = policyName(policies, bucket, rate, failClosed);
  if (policies === undefined || name === undefined) return hitLimit(deps.cache(), req.tenantId, bucket, rate, key, now, failClosed);
  const dim = bucket.slice(bucket.lastIndexOf('.') + 1);
  const hash = (v: string): string => sha256Hex(v).slice(0, 32);
  const subject = dim === 'email' ? `${req.tenantId}:${key}` : key;
  const take = await policies.take(name, { ip: req.ip === undefined ? undefined : hash(req.ip), [dim]: hash(subject), tenant: req.tenantId });
  if (!take.ok) {
    const retry = Math.max(1, Math.ceil(take.retryAfterMs / 1000));
    throw authError(429, 'auth.rate.limited', 'Too many attempts. Try again later', { headers: { 'retry-after': String(retry) } });
  }
}

/** The policy that counts `bucket`: a named one, else the built-in `auth:<bucket>:<rate>`, else undefined (no `ratelimit`). */
function policyName(policies: RatePolicies | undefined, bucket: string, rate: string, failClosed: boolean): string | undefined {
  if (policies === undefined) return undefined;
  const named = policyNames(bucket).find((n) => policies.has(n));
  if (named !== undefined || policies.ensure === undefined) return named;
  const builtin = `auth:${bucket}:${rate}`;
  const dim = bucket.slice(bucket.lastIndexOf('.') + 1);
  policies.ensure(builtin, rate, { by: [dim, 'tenant'], onStoreError: failClosed ? 'deny' : 'allow' });
  return builtin;
}

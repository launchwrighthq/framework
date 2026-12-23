// The rate limits of an endpoint: which buckets a call charges, and how.
import { HttpError, isRateSpec, parseRate, RATE_POLICIES, RATE_STORE, type RateTake, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, LaunchwrightError, LOGGER, messageOf } from '@launchwrighthq/kernel';
import type { ApiConfig } from '../config.mts';
import { callerKey } from './actor.mts';

/** One charge of a call: a `ratelimit` policy, and how many takes of its bucket the call costs. */
export interface RateCharge {
  policy: string;
  /** A positive integer. Default: 1. */
  cost?: number;
}

/** A rate such as `60/min`, a policy name, or a list of them. A list entry can give a policy a cost. */
export type EndpointRate = string | ReadonlyArray<string | RateCharge>;

/**
 * The charges of `rate` in order. Throws `http.rate.invalid` for a bad inline rate, and
 * `api.endpoint.rate` for a cost that is not a positive integer or that belongs to an inline rate.
 */
export function rateCharges(rate: EndpointRate | undefined): RateCharge[] {
  const list = rate === undefined ? [] : typeof rate === 'string' ? [rate] : rate;
  return list.map((entry) => {
    const charge: RateCharge = typeof entry === 'string' ? { policy: entry } : entry;
    const inline = isRateSpec(charge.policy);
    if (inline) parseRate(charge.policy);
    if (charge.cost !== undefined && (inline || !Number.isSafeInteger(charge.cost) || charge.cost < 1)) {
      throw new LaunchwrightError(
        'api.endpoint.rate',
        inline ? `The inline rate "${charge.policy}" takes no cost. Name a ratelimit policy.` : `The cost of rate limit "${charge.policy}" must be a positive integer, not ${charge.cost}.`,
        { context: { policy: charge.policy, cost: charge.cost } },
      );
    }
    return charge;
  });
}

/** The charges as one text for the docs: `notes.write, tenant.write (cost 5)`. */
export function rateText(charges: readonly RateCharge[]): string {
  return charges.map((c) => (c.cost === undefined ? c.policy : `${c.policy} (cost ${c.cost})`)).join(', ');
}

/** The policy that the per-caller bucket uses when config `api.rateLimit` is absent. */
export const DEFAULT_POLICY = 'api.default';

/**
 * The subject of a named policy: `api-key` is the caller key (the key, the OAuth client and user,
 * the user, or the address), so each caller gets its own bucket. `route` is the route id.
 */
function apiSubject(ctx: RequestContext, scope: string): Record<string, string | undefined> {
  const a = ctx.actor as Record<string, unknown> | undefined;
  const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
  return { 'api-key': callerKey(ctx), user: text(a?.userId ?? a?.id), tenant: text(a?.tenantId), ip: ctx.ip ?? ctx.remoteAddr, route: scope };
}

/** Charges `cost` takes (default 1) of the named policy `name` of the `ratelimit` module and gives the take. Over the limit: 429 `api.rate.limited`. */
export async function chargePolicy(ctx: RequestContext, name: string, scope: string, cost?: number): Promise<RateTake> {
  const policies = ctx.container.has(RATE_POLICIES) ? ctx.get(RATE_POLICIES) : undefined;
  if (policies === undefined || !policies.has(name)) {
    throw new LaunchwrightError('api.rate.policy', `Rate limit "${name}" is not a rate such as 600/min, and no ratelimit policy has this name.`, {
      context: { policy: name },
    });
  }
  const take = await policies.take(name, apiSubject(ctx, scope), ...(cost === undefined ? [] : [{ cost }]));
  if (!take.ok) {
    throw new HttpError(429, 'api.rate.limited', `Over the rate limit ${name} for this caller`, {
      headers: {
        'retry-after': String(Math.max(1, Math.ceil(take.retryAfterMs / 1000))),
        'x-ratelimit-limit': String(take.limit),
        'x-ratelimit-remaining': String(take.remaining),
        'x-ratelimit-reset': String(Math.ceil(take.resetAt / 1000)),
      },
    });
  }
  return take;
}

/** The per-caller bucket of all endpoints: config `api.rateLimit`, else policy `api.default` when it exists. */
export function callerBucket(ctx: RequestContext, cfg: ApiConfig): string | undefined {
  if (cfg.rateLimit !== undefined) return cfg.rateLimit;
  return ctx.container.has(RATE_POLICIES) && ctx.get(RATE_POLICIES).has(DEFAULT_POLICY) ? DEFAULT_POLICY : undefined;
}

/**
 * Charges one bucket of the caller. An inline rate (`60/min`) counts in `RATE_STORE`, and a
 * container without it throws `kernel.unbound`; any other text names a `ratelimit` policy. Over
 * the limit: 429 `api.rate.limited` with `Retry-After`. `cost` counts for a policy only. Gives the
 * take of a policy, which a refund needs, and undefined for an inline rate.
 */
export async function charge(ctx: RequestContext, spec: string, scope: string, cost?: number): Promise<RateTake | undefined> {
  if (!isRateSpec(spec)) return chargePolicy(ctx, spec, scope, cost);
  const rate = parseRate(spec);
  const store = ctx.get(RATE_STORE);
  const now = ctx.get(CLOCK).now();
  const hit = await store.hit(`api:${spec}:${scope}:${callerKey(ctx)}`, rate.windowMs, now);
  if (hit.count > rate.limit) {
    const wait = Math.max(1, Math.ceil((hit.resetAt - now) / 1000));
    throw new HttpError(429, 'api.rate.limited', `At most ${spec} for this caller`, { headers: { 'retry-after': String(wait) } });
  }
  return undefined;
}

/**
 * Charges the rate limits of one call in order. When one refuses, the policies before it get their
 * takes back, so a full bucket never uses up another one. An inline rate has no refund.
 */
export async function chargeAll(ctx: RequestContext, charges: readonly RateCharge[], scope: string): Promise<void> {
  const takes: RateTake[] = [];
  try {
    for (const { policy, cost } of charges) {
      const take = await charge(ctx, policy, scope, cost);
      if (take !== undefined) takes.push(take);
    }
  } catch (err) {
    for (const take of takes) await giveBack(ctx, take);
    throw err;
  }
}

/** Refunds one take. A failure is logged only: the caller still gets the refusal of the limit. */
async function giveBack(ctx: RequestContext, take: RateTake): Promise<void> {
  try {
    await ctx.get(RATE_POLICIES).refund?.(take);
  } catch (err) {
    if (ctx.container.has(LOGGER)) ctx.get(LOGGER).warn('api.rate.refund_failed', { policy: take.policy, error: messageOf(err) });
  }
}

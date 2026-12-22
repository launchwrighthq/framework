// The http middleware of a named policy: 429 with Retry-After and the X-RateLimit headers.
import { errorBody, type Middleware, RATE_POLICIES, type RatePolicies, type RateSubject, type RateTake, type RequestContext } from '@launchwrighthq/http';

export interface RateLimitPolicyOptions {
  /** The subject of the request. Default: `subjectOf(ctx)`. */
  subject?: (ctx: RequestContext) => RateSubject;
  /** The limiter. Default: `RATE_POLICIES` of the request container. */
  limiter?: RatePolicies;
}

/**
 * The subject of a request: the route parameters, then `ip` (the client address), `user`,
 * `tenant` and `api-key` from the actor, and `bot` from the route parameter `bot`.
 */
export function subjectOf(ctx: RequestContext): RateSubject {
  const a = ctx.actor as Record<string, unknown> | undefined;
  const text = (v: unknown): string | undefined => (typeof v === 'string' || typeof v === 'number' ? String(v) : undefined);
  return {
    ...ctx.params,
    ip: ctx.ip ?? ctx.remoteAddr,
    user: text(a?.userId ?? a?.id),
    tenant: text(a?.tenantId),
    'api-key': text(a?.keyId),
    bot: ctx.params.bot,
  };
}

/** The `X-RateLimit-*` headers of a take. `X-RateLimit-Reset` is the time of a full bucket in epoch seconds. */
export function rateHeaders(take: RateTake): Record<string, string> {
  return {
    'x-ratelimit-limit': String(take.limit),
    'x-ratelimit-remaining': String(take.remaining),
    'x-ratelimit-reset': String(Math.ceil(take.resetAt / 1000)),
  };
}

function withHeaders(res: Response, headers: Record<string, string>): Response {
  const copy = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
  for (const [name, value] of Object.entries(headers)) copy.headers.set(name, value);
  return copy;
}

/**
 * Limits each request with policy `name`. Every response gets `X-RateLimit-Limit`,
 * `X-RateLimit-Remaining` and `X-RateLimit-Reset`. A refused request gets 429
 * `ratelimit.limited` with `Retry-After` in seconds.
 */
export function rateLimitPolicy(name: string, opts: RateLimitPolicyOptions = {}): Middleware {
  return async (ctx, next) => {
    const limiter = opts.limiter ?? ctx.get(RATE_POLICIES);
    const take = await limiter.take(name, (opts.subject ?? subjectOf)(ctx));
    // A subject without a `by` field under `onMissing: 'skip'` was not counted, so no headers.
    if ((take as { skipped?: boolean }).skipped === true) return next();
    const headers = rateHeaders(take);
    if (!take.ok) {
      return errorBody(429, 'ratelimit.limited', 'Too many requests', { ...headers, 'retry-after': String(Math.max(1, Math.ceil(take.retryAfterMs / 1000))) });
    }
    return withHeaders(await next(), headers);
  };
}

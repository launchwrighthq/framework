import { LaunchwrightError } from '@launchwrighthq/kernel';
import { RATE_STORE } from '../tokens.mts';
import { errorBody, type RequestContext, withHeaders } from './context.mts';
import type { Middleware } from './middleware.mts';
import { withInlineRates } from './rate-register.mts';

/** A parsed rate such as `60/min`. */
export interface Rate {
  readonly limit: number;
  readonly windowMs: number;
}

const UNITS: Record<string, number> = {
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

/** Parses `<count>/<unit>` or `<count>/<n><unit>`, for example `60/min`, `5/s` or `100/15m`. Units: s, sec, second, m, min, minute, h, hour, d, day. */
export function parseRate(spec: string): Rate {
  const m = /^\s*([1-9][0-9]*)\s*\/\s*([1-9][0-9]*)?\s*([a-z]+)\s*$/.exec(spec);
  const unit = m?.[3] === undefined ? undefined : UNITS[m[3]];
  if (m === null || unit === undefined) {
    throw new LaunchwrightError('http.rate.invalid', `"${spec}" is not a rate. Use <count>/<unit>, for example 60/min`, { context: { spec } });
  }
  return { limit: Number(m[1]), windowMs: Number(m[2] ?? 1) * unit };
}

/** One hit of a fixed window. */
export interface RateHit {
  /** The number of hits in the window, this one included. */
  count: number;
  /** The end of the window, in milliseconds since the epoch. */
  resetAt: number;
}

/**
 * The counters of `rateLimit`. A fixed window per key: `hit` adds one to the counter of the
 * window that holds `now`. The `cache` module can back it with `incr(key, 1, ttl)`.
 */
export interface RateStore {
  /** True when the counts live in the memory of one process. A deployed app refuses such a store for an inline rate. */
  readonly local?: boolean;
  hit(key: string, windowMs: number, now: number): Promise<RateHit>;
}

/** A `RateStore` in process memory. It drops a window after its end. */
export class MemoryRateStore implements RateStore {
  readonly local = true;
  private readonly windows = new Map<string, RateHit>();
  private lastSweep = 0;

  hit(key: string, windowMs: number, now: number): Promise<RateHit> {
    const start = Math.floor(now / windowMs) * windowMs;
    const id = `${key}@${start}`;
    const current = this.windows.get(id) ?? { count: 0, resetAt: start + windowMs };
    current.count += 1;
    this.windows.set(id, current);
    if (now - this.lastSweep >= 1_000) this.sweep(now);
    return Promise.resolve({ ...current });
  }

  /** The number of open windows. */
  get size(): number {
    return this.windows.size;
  }

  private sweep(now: number): void {
    this.lastSweep = now;
    for (const [id, w] of this.windows) if (w.resetAt <= now) this.windows.delete(id);
  }
}

/** True when `spec` is an inline rate such as `60/min`. Any other text names a policy of the `ratelimit` module. */
export function isRateSpec(spec: string): boolean {
  return /^\s*[0-9]+\s*\//.test(spec);
}

/** The subject of a named policy: the values that its `by` fields read, for example `{ ip, email }`. */
export type RateSubject = Readonly<Record<string, string | undefined>>;

/** The answer of one take of a named policy. */
export interface RateTake {
  /** True when the call may go on. */
  ok: boolean;
  /** The policy name. */
  policy: string;
  /** The limit of the policy (the bucket size for a token bucket). */
  limit: number;
  /** The takes left now. */
  remaining: number;
  /** When the counter is back at the full limit, in milliseconds since the epoch. */
  resetAt: number;
  /** 0 when `ok`, else the wait before a take can pass, in milliseconds. */
  retryAfterMs: number;
}

/** The route middleware of a named policy, and where it runs in the route chain. */
export interface RatePolicyRoute {
  middleware: Middleware;
  /** True when the policy keys by the actor (`user`, `tenant`, `api-key`), so it runs after the guards. */
  afterGuards: boolean;
}

/**
 * Named rate limit policies. The `ratelimit` module binds it as `RATE_POLICIES`. The `http` routes,
 * and the `api`, `auth` and `abuse` modules, use a named policy through it when it is bound.
 */
export interface RatePolicies {
  /** True when a policy of this name exists. */
  has(name: string): boolean;
  /** Takes one unit (or `cost`) of the bucket of `subject`. */
  take(name: string, subject: RateSubject, opts?: { cost?: number }): Promise<RateTake>;
  /** The state of the bucket of `subject`, without a take. */
  peek(name: string, subject: RateSubject): Promise<RateTake>;
  /**
   * Gives a passed take back, for a call that a later limit refused. Gives true when the store gave
   * it back. Without it, the take stays.
   */
  refund?(take: RateTake): Promise<boolean>;
  /** The route middleware of a policy. Throws for an unknown name. */
  route(name: string): RatePolicyRoute;
  /**
   * The route middleware of an inline rate such as `60/min` on the route `route` (its id, or method
   * and path). `buildHonoApp` uses it when it exists, so the count is in the shared store of the
   * module and not in one process. Without it, `buildHonoApp` uses `rateLimit`. `onStoreError`
   * `deny` refuses while the store is down (default `allow`).
   */
  inline?(spec: string, route: string, opts?: { onStoreError?: 'allow' | 'deny' }): RatePolicyRoute;
  /**
   * Adds the fixed-window policy `name` of the rate `spec` in the default store, keyed by the
   * subject fields `by`, unless a policy of that name exists. A module uses it for a built-in limit,
   * such as the sign-in limits of `auth`, so the count is in the shared store. `name` holds a `:`,
   * so it never meets a config policy. `onStoreError` `deny` refuses while the store is down.
   */
  ensure?(name: string, spec: string, opts: { by: readonly string[]; onStoreError?: 'allow' | 'deny' }): void;
}

export interface RateLimitOptions {
  /** The counter key. The default is the route and the client address. */
  key?: (ctx: RequestContext) => string;
  /** The store. The default is `RATE_STORE` from the request container, and a container without it throws `kernel.unbound`. */
  store?: RateStore;
  /** The clock, for tests. */
  now?: () => number;
}

function defaultKey(ctx: RequestContext): string {
  const route = ctx.route === undefined ? ctx.url.pathname : (ctx.route.id ?? `${ctx.route.method} ${ctx.route.path}`);
  return `${route}|${ctx.ip ?? ctx.remoteAddr ?? 'unknown'}`;
}

/**
 * Limits requests per key with a fixed window. Over the limit, the response is 429 with
 * `Retry-After`. Every response gets `X-RateLimit-Limit`, `X-RateLimit-Remaining` and
 * `X-RateLimit-Reset` (the end of the window in epoch seconds), as the `ratelimit` module sends them.
 * `buildHonoApp` adds the rate to the rate register when it mounts the middleware.
 */
export function rateLimit(spec: string, opts: RateLimitOptions = {}): Middleware {
  const rate = parseRate(spec);
  const keyOf = opts.key ?? defaultKey;
  const now = opts.now ?? Date.now;
  const given = opts.store;
  const limit: Middleware = async (ctx, next) => {
    const store = given ?? ctx.container.get(RATE_STORE);
    const t = now();
    const hit = await store.hit(`rl:${spec}:${keyOf(ctx)}`, rate.windowMs, t);
    const resetSeconds = Math.max(0, Math.ceil((hit.resetAt - t) / 1000));
    const headers: Record<string, string> = {
      'x-ratelimit-limit': String(rate.limit),
      'x-ratelimit-remaining': String(Math.max(0, rate.limit - hit.count)),
      'x-ratelimit-reset': String(Math.ceil(hit.resetAt / 1000)),
    };
    if (hit.count > rate.limit) {
      return errorBody(429, 'http.rate.limited', 'Too many requests', { ...headers, 'retry-after': String(Math.max(1, resetSeconds)) });
    }
    return withHeaders(await next(), headers);
  };
  return withInlineRates(limit, () => [given === undefined ? { spec } : { spec, store: given }]);
}

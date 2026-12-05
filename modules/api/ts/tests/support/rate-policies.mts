// RATE_POLICIES as the `ratelimit` module gives it, on one shared count: two apps that bind the same
// object act as two replicas on one ratelimit store. `inline(spec, route)` adds `inline:<route>`.
// `down = true` is a store outage: each policy answers its `onStoreError` rule (default `allow`).
import { parseRate, type RatePolicies, type RateSubject, type RateTake } from '@launchwrighthq/http';

export type SharedRatePolicies = RatePolicies & { down: boolean };

export function sharedRatePolicies(now: () => number = () => 1_800_000_000_000): SharedRatePolicies {
  const limits = new Map<string, { limit: number; windowMs: number; onStoreError: 'allow' | 'deny' }>();
  const counts = new Map<string, number>();
  const state = (name: string, subject: RateSubject, add: number): RateTake => {
    const rate = limits.get(name);
    if (rate === undefined) throw new Error(`no policy ${name}`);
    if (policies.down) {
      const ok = rate.onStoreError === 'allow';
      return { ok, policy: name, limit: rate.limit, remaining: ok ? rate.limit : 0, resetAt: now() + rate.windowMs, retryAfterMs: ok ? 0 : rate.windowMs };
    }
    const start = Math.floor(now() / rate.windowMs) * rate.windowMs;
    const key = `${name}|${subject.ip ?? ''}|${start}`;
    const used = (counts.get(key) ?? 0) + add;
    counts.set(key, used);
    const remaining = Math.max(0, rate.limit - used);
    const resetAt = start + rate.windowMs;
    return { ok: used <= rate.limit, policy: name, limit: rate.limit, remaining, resetAt, retryAfterMs: remaining > 0 ? 0 : resetAt - now() };
  };
  const policies: SharedRatePolicies = {
    down: false,
    has: (name) => limits.has(name),
    take: async (name, subject) => state(name, subject, 1),
    peek: async (name, subject) => state(name, subject, 0),
    route: () => {
      throw new Error('not used');
    },
    inline: (spec, route, opts) => {
      limits.set(`inline:${route}`, { ...parseRate(spec), onStoreError: opts?.onStoreError ?? 'allow' });
      return { middleware: async (_ctx, next) => next(), afterGuards: false };
    },
  };
  return policies;
}

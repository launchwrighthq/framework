// The view of the rate limiter that counts per tenant.
import { requireTenant } from '@launchwrighthq/db';
import type { RateSubject } from '@launchwrighthq/http';
import { rateLimitPolicy } from '../http/middleware.mts';
import type { RateLimiter } from './limiter.mts';

/** The part of `RateLimiter` that works on one bucket. It fits `RatePolicies` of `http`. */
export type TenantLimiter = Pick<RateLimiter, 'has' | 'policy' | 'take' | 'peek' | 'reset' | 'refund' | 'reserve' | 'release' | 'route'>;

/**
 * A view of `limiter` with the ambient tenant in each bucket key, so one email or address has one
 * count per tenant. The subject gets the field `tenant` when it has none. A call that names a
 * subject throws `db.tenant.missing` without an ambient tenant. `refund` and `release` use the
 * bucket of the take.
 */
export function tenantLimiter(limiter: RateLimiter): TenantLimiter {
  const own = (subject: RateSubject, tenant: string): RateSubject => ({ ...subject, tenant: subject.tenant ?? tenant });
  const view: TenantLimiter = {
    has: (name) => limiter.has(name),
    policy: (name) => limiter.policy(name),
    take: async (name, subject, opts) => {
      const tenant = requireTenant();
      return limiter.take(name, own(subject, tenant), { ...opts, tenant });
    },
    peek: async (name, subject, opts) => {
      const tenant = requireTenant();
      return limiter.peek(name, own(subject, tenant), { ...opts, tenant });
    },
    reset: async (name, subject) => {
      const tenant = requireTenant();
      return limiter.reset(name, own(subject, tenant), { tenant });
    },
    refund: async (take, opts) => limiter.refund(take, opts),
    reserve: async (items) => {
      const tenant = requireTenant();
      return limiter.reserve(items.map((item) => ({ ...item, subject: own(item.subject, tenant), tenant })));
    },
    release: async (reservation) => limiter.release(reservation),
    route: (name) => ({ ...limiter.route(name), middleware: rateLimitPolicy(name, { limiter: view }) }),
  };
  return view;
}

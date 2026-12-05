import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState, Json } from '../../services/state.mts';

/** The version of the `loadBalancer` driver interface. A breaking change bumps it. */
export const LOAD_BALANCER_SPEC_VERSION = '1';

export const lbOrigin = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/, 'must be lower case letters, digits, dashes and underscores'),
  /** The address or hostname of the origin. */
  address: z.string().min(1),
  /** The relative share of traffic. Default 1. */
  weight: z.number().int().min(0).max(100).default(1),
});
export type LbOrigin = z.infer<typeof lbOrigin>;

/** `[loadBalancer]` settings: one pool of origins with an optional health check. */
export const loadBalancerSettings = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/, 'must be lower case letters, digits, dashes and underscores'),
  origins: z.array(lbOrigin).min(1),
  healthCheck: z.strictObject({ path: z.string().startsWith('/') }).optional(),
});
export type LoadBalancerSettings = z.infer<typeof loadBalancerSettings>;

/** The neutral value of a pool: origins sorted by name, and the health check path or null. */
export function poolValue(origins: readonly LbOrigin[], healthPath: string | null): Json {
  const sorted = [...origins].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { origins: sorted.map((o) => ({ name: o.name, address: o.address, weight: o.weight })), healthCheck: healthPath };
}

export function loadBalancerState(s: LoadBalancerSettings): EdgeState {
  return { [`pool ${s.name}`]: poolValue(s.origins, s.healthCheck?.path ?? null) };
}

/** A pool of origins with health checks. */
export type LoadBalancerDriver = EdgeDriver<LoadBalancerSettings>;

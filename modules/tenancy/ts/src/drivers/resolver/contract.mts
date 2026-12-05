import type { Driver } from '@launchwrighthq/kernel';

/** The version of the `resolver` driver kind's interface. A breaking change bumps it. */
export const RESOLVER_SPEC_VERSION = '1';

/**
 * What a resolver reads from a request. The tenant service then finds the tenant row:
 * - `id`: a tenant id (a UUID).
 * - `slug`: a tenant slug.
 * - `host`: a custom domain; a `verified` row of `tenancy_domains` names the tenant.
 */
export type TenantHint = { by: 'id'; id: string } | { by: 'slug'; slug: string } | { by: 'host'; host: string };

/** The input of one resolution. */
export interface ResolveInput {
  req: Request;
  /** True when the caller is trusted (an internal service). Only then may a header name the tenant. */
  trusted: boolean;
  /**
   * The host that the browser asked for, with an optional port, when it is not the host of
   * `req.url`. The `http` module gives `ctx.host`, which holds a trusted `X-Forwarded-Host` behind
   * an edge. A resolver that reads the host reads this first.
   */
  host?: string;
}

/**
 * Reads the tenant of a request. A resolver reads the URL and the headers
 * only, never the body, and does not use the database. It gives `null` when the request does not
 * name a tenant in its way, and the next resolver in config `tenancy.resolvers` runs.
 */
export interface TenantResolver extends Driver {
  resolve(input: ResolveInput): TenantHint | null;
}

/** A stable text form of a hint, for a cache key and for logs. */
export function hintKey(h: TenantHint): string {
  switch (h.by) {
    case 'id':
      return `id:${h.id}`;
    case 'slug':
      return `slug:${h.slug}`;
    case 'host':
      return `host:${h.host}`;
  }
}

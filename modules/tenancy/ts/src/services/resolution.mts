// Tenant resolution: the resolvers in config order, then the tenant row.
import { hintKey, type ResolveInput, type TenantHint } from '../drivers/resolver/contract.mts';
import type { TenantRow } from '../schema.mts';
import type { TtlCache } from './cache.mts';
import type { DomainService } from './domains.mts';
import type { ResolverManager } from './managers.mts';
import type { TenantService } from './tenants.mts';

/**
 * The result of a resolution.
 * - `found`: the tenant row and the resolver that named it.
 * - `none`: no resolver named a tenant.
 * - `unknown`: a resolver named a tenant that does not exist, or a custom domain that is not verified.
 */
export type Resolution =
  | { kind: 'found'; tenant: TenantRow; resolver: string; hint: TenantHint }
  | { kind: 'none' }
  | { kind: 'unknown'; resolver: string; hint: TenantHint };

/**
 * Runs the resolvers in config order. The first resolver that gives a hint decides: a hint for a
 * tenant that does not exist gives `unknown`, and the next resolvers do not run. So an unknown
 * subdomain never falls through to the default tenant. The tenant row of a hint stays in the
 * cache for `tenancy.cacheTtlMs`; a write to a tenant or a domain clears the cache.
 */
export class TenantResolution {
  constructor(
    private readonly resolvers: ResolverManager,
    private readonly tenants: Pick<TenantService, 'get' | 'bySlug'>,
    private readonly domains: Pick<DomainService, 'tenantOf'>,
    private readonly cache: TtlCache<TenantRow | null>,
  ) {}

  async resolve(input: ResolveInput): Promise<Resolution> {
    for (const name of this.resolvers.order) {
      const hint = this.resolvers.driver(name).resolve(input);
      if (!hint) continue;
      const tenant = await this.lookup(hint);
      return tenant ? { kind: 'found', tenant, resolver: name, hint } : { kind: 'unknown', resolver: name, hint };
    }
    return { kind: 'none' };
  }

  /** The tenant row of a hint, or null. */
  async lookup(hint: TenantHint): Promise<TenantRow | null> {
    const key = hintKey(hint);
    const cached = this.cache.get(key);
    if (cached) return cached.value;
    let row: TenantRow | undefined;
    switch (hint.by) {
      case 'id':
        row = await this.tenants.get(hint.id);
        break;
      case 'slug':
        row = await this.tenants.bySlug(hint.slug);
        break;
      case 'host': {
        const id = await this.domains.tenantOf(hint.host);
        row = id ? await this.tenants.get(id) : undefined;
        break;
      }
    }
    this.cache.set(key, row ?? null);
    return row ?? null;
  }
}

import { token } from '@launchwrighthq/kernel';
import type { TenantRow } from './schema.mts';
import type { BrandLoader } from './services/brand.mts';
import type { DomainService } from './services/domains.mts';
import type { DnsManager, ResolverManager } from './services/managers.mts';
import type { TenantResolution } from './services/resolution.mts';
import type { TenantService } from './services/tenants.mts';

/** The tenant rows and the platform actions. */
export const TENANTS = token<TenantService>('tenancy.tenants');

/** The custom domains and their DNS check. */
export const TENANT_DOMAINS = token<DomainService>('tenancy.domains');

/** The tenant resolvers, in config order. */
export const TENANT_RESOLVERS = token<ResolverManager>('tenancy.resolvers');

/** The resolvers plus the tenant lookup, with the cache. The middleware uses it. */
export const TENANT_RESOLUTION = token<TenantResolution>('tenancy.resolution');

/** The DNS drivers of the custom domain check. */
export const TENANCY_DNS = token<DnsManager>('tenancy.dns');

/** The `fetch` of the DoH driver. Default: the global fetch. A test binds a recorded fetch here. */
export const TENANCY_FETCH = token<typeof fetch>('tenancy.fetch');

/** The `brand.json` loader. */
export const BRANDS = token<BrandLoader>('tenancy.brands');

/** The tenant row of the current request. The middleware binds it in the request scope. */
export const CURRENT_TENANT = token<TenantRow>('tenancy.current');

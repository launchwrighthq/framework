// The public API of @launchwrighthq/tenancy.
export { TENANT_PAGE_MAX, type TenancyConfig, tenancyConfig } from './config.mts';
export * from './events.mts';
export { DNS_RECORD_TYPES, DNS_SPEC_VERSION, DNS_TYPE_CODES, type DnsLookup, type DnsRecordType, dnsName, recordText } from './drivers/dns/contract.mts';
export { AuthoritativeDnsLookup, type DirectQuery, type DnsFallback, nodeDirectQuery } from './drivers/dns/authoritative.mts';
export { DOH_URL, DohDnsLookup, unquoteTxt } from './drivers/dns/doh.mts';
export { FakeDnsLookup } from './drivers/dns/fake.mts';
export { hintKey, RESOLVER_SPEC_VERSION, type ResolveInput, type TenantHint, type TenantResolver } from './drivers/resolver/contract.mts';
export { FakeTenantResolver } from './drivers/resolver/fake.mts';
export { HeaderTenantResolver } from './drivers/resolver/header.mts';
export { HostTenantResolver } from './drivers/resolver/host.mts';
export { PathTenantResolver } from './drivers/resolver/path.mts';
export { SingleTenantResolver } from './drivers/resolver/single.mts';
export { RECHECK_DOMAINS_JOB, type RecheckOptions, type RecheckSummary, recheckDomains, recheckDomainsJob } from './jobs/recheck-domains.mts';
export { tenancyPermissions } from './permissions.mts';
export { tenancyProvider } from './provider.mts';
export { DOMAIN_STATES, type DomainRow, type DomainState, domains, TENANT_STATUSES, type TenantRow, type TenantStatus, tenants } from './schema.mts';
export { BRAND_FILE, BRAND_VARIANTS, type Brand, type BrandInput, BrandLoader, brandSchema, type BrandVariant, type LoadedBrand } from './services/brand.mts';
export { TtlCache } from './services/cache.mts';
export {
  type CheckOutcome,
  type CheckResult,
  DOMAIN_LOCK_SPACE,
  type DomainOptions,
  DomainService,
  VERIFY_LABEL,
  VERIFY_VALUE_PREFIX,
  type VerificationRecord,
  verificationRecord,
} from './services/domains.mts';
export { asTenantSlug, forEachTenant } from './services/each.mts';
export { parseTenantKey, tenantKey, tenantKeyPrefix } from './services/keys.mts';
export { DnsManager, type ResolveConfig, ResolverManager } from './services/managers.mts';
export { type TenantContext, type TenantMiddleware, type TenantMiddlewareOptions, tenantMiddleware } from './services/middleware.mts';
export { isHostname, isPublicSuffix, normalizeHost, TENANT_SLUG } from './services/names.mts';
export { type Resolution, TenantResolution } from './services/resolution.mts';
export {
  type DefaultTenant,
  defaultTenantSql,
  type NewTenant,
  seedDefaultTenant,
  type TenantPage,
  type TenantPageQuery,
  type TenantPatch,
  TenantService,
} from './services/tenants.mts';
export { BRANDS, CURRENT_TENANT, TENANCY_DNS, TENANCY_FETCH, TENANT_DOMAINS, TENANT_RESOLUTION, TENANT_RESOLVERS, TENANTS } from './tokens.mts';

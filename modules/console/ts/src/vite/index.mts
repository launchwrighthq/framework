// @launchwrighthq/console/vite: the bundle guard, the tenant console build and the page discovery. Node only.
export { type BundleGuardOptions, bundleGuard, type ForbiddenModule, forbiddenIn, modulePath } from './services/bundle-guard.mts';
export { findPageFiles, PAGES_MODULE, pageDiscovery, type PageDiscoveryOptions, pagesModuleCode } from './services/page-discovery.mts';
export { PLATFORM_PAGES, TENANT_FLAG, tenantConsole, type TenantConsoleOptions } from './services/tenant.mts';

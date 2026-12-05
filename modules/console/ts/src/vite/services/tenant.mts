// The tenant console build: the same page tree with the tenant flag on and the bundle guard.
import type { UserConfig } from 'vite';
import { bundleGuard, type ForbiddenModule } from './bundle-guard.mts';

/** The global that the page catalogue reads. True removes the platform pages from the build. */
export const TENANT_FLAG = '__LW_CONSOLE_TENANT__';

/** The folder of the platform-only generic pages, in the workspace and in an installed package. */
export const PLATFORM_PAGES = /\/src\/console\/platform\//;

export interface TenantConsoleOptions {
  /** More modules the tenant bundle may not carry, for example the platform pages of the project. */
  forbid?: readonly ForbiddenModule[];
}

/**
 * The Vite config of the tenant console. Merge it over `consolePreset()`:
 * `mergeConfig(consolePreset(), tenantConsole({ forbid: [/\/src\/pages\/platform\//] }))`.
 * It defines the tenant flag as true and adds `bundleGuard` with the platform pages forbidden.
 */
export function tenantConsole(opts: TenantConsoleOptions = {}): UserConfig {
  return {
    define: { [TENANT_FLAG]: 'true' },
    plugins: [bundleGuard({ forbid: [PLATFORM_PAGES, ...(opts.forbid ?? [])], bundle: 'tenant console' })],
  };
}

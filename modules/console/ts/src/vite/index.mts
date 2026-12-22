// @launchwrighthq/console/vite: the bundle guard, the tenant console build, the page discovery, the
// static loading screen, and the console kind bundle with its guard and its ESLint rule. Node only.
export { type ConsoleLoaderBrand, type ConsoleLoaderHtml, consoleLoaderHtml, type ConsoleLoaderHtmlOptions } from '../react/services/loader-static.mts';
export { consoleLoader, type ConsoleLoaderOptions } from './services/loader.mts';
export { type BundleGuardOptions, bundleGuard, type ForbiddenModule, forbiddenIn, modulePath, renderedChunks } from './services/bundle-guard.mts';
export { findPageFiles, PAGES_MODULE, pageDiscovery, type PageDiscoveryOptions, pagesModuleCode } from './services/page-discovery.mts';
export { enabledModules } from './services/page-modules.mts';
export { PLATFORM_PAGES, TENANT_FLAG, tenantConsole, type TenantConsoleOptions } from './services/tenant.mts';
export { buildConsoleKind, type KindBuildOptions } from './services/kind-build.mts';
export { consoleDemo, DEMO_DATA, DEMO_HOOK_FILE, DEMO_HOOK_MARKER, type DemoDefineData, demoDefines, demoHookCode } from './services/demo.mts';
export { consoleKindsPlugin, type KindImportsOptions, type KindLintContext, kindImportsRule } from './services/kind-lint.mts';
export {
  checkKindFolders,
  consoleKind,
  type ConsoleKindOptions,
  definedKind,
  foldersOf,
  foreignPage,
  inFolders,
  KIND_FLAG,
  type KindFolders,
  kindGuard,
  KINDS_FILE,
  readKindFolders,
} from './services/kinds.mts';

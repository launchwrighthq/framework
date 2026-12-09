// The public API of @launchwrighthq/i18n that a browser bundle can load: the translator, the catalog
// types and the locale helpers. The provider, the catalog files and the LLM translation are
// `@launchwrighthq/i18n/server`.
export { type I18nConfig, i18nConfig, localeInfoSchema } from './config.mts';
export { type CheckOptions, type CheckReport, checkCatalogs } from './services/check.mts';
export type { CatalogSet } from './services/files.mts';
export { driftedKeys, flattenNamespaces, fnv1a, missingKeys, sourceHashes } from './services/hashes.mts';
export {
  type Catalog,
  createMessages,
  flattenCatalog,
  formatMessage,
  type MessageValues,
  type Messages,
  type MessagesOptions,
  messageSyntaxError,
  type NamespaceLoader,
  splitKey,
} from './services/messages.mts';
export {
  baseOf,
  createLocaleRegistry,
  type Direction,
  type LocaleInfo,
  type LocaleRegistry,
  REGISTRY_DATA,
  type RegistryData,
} from './services/registry.mts';
export {
  createLocaleResolver,
  type I18nResolver,
  type LocaleRequest,
  type LocaleResolver,
  type LocaleResolverConfig,
  parseAcceptLanguage,
} from './services/resolver.mts';
export { createSegmentRule, type SegmentRule, type SegmentRuleOptions } from './services/segments.mts';
export { renderStandaloneSegments, type StandaloneOptions } from './services/standalone.mts';
export { LOCALE_REGISTRY, LOCALE_RESOLVER, MESSAGES } from './tokens.mts';

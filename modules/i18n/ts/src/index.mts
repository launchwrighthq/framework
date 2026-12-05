// The public API of @launchwrighthq/i18n.
export { type I18nConfig, i18nConfig, localeInfoSchema } from './config.mts';
export { type TranslatePayload, translateJob, translatePayload } from './jobs/translate.job.mts';
export { i18nProvider } from './provider.mts';
export { type CheckOptions, type CheckReport, checkCatalogs } from './services/check.mts';
export { type CatalogSet, fileLoader, readCatalogs, readManifest, writeCatalog, writeManifest } from './services/files.mts';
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
export { llmTranslator, loadLlm, type ProjectTranslateOptions, shippedPromptsDir, TRANSLATE_PROMPT, TRANSLATE_TASK, translateProject, translationLibrary } from './services/llm.mts';
export {
  placeholdersOf,
  translateCatalogs,
  type TranslateEntry,
  translationError,
  type TranslateOptions,
  type TranslateReport,
  type TranslateRequest,
  translationWork,
  type Translator,
} from './services/translate.mts';
export { renderStandaloneSegments, type StandaloneOptions } from './services/standalone.mts';
export { LOCALE_REGISTRY, LOCALE_RESOLVER, MESSAGES } from './tokens.mts';

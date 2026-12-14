// The public API of @launchwrighthq/audience.
export { type AudienceConfig, type AudienceConfigInput, audienceConfig, type LanguageReader, type PageResolver } from './config.mts';
export { type UserAcquiredPayload, userAcquired } from './events.mts';
export { acquisitionSchema, devicesSchema, geoSchema, getAcquisition, getDevices, getGeo, getLanguages, getOptions, getReach, languagesSchema, optionsSchema, reachSchema } from './http/audience.mts';
export { snapshotsJob } from './jobs/snapshots.job.mts';
export { searchConsoleJob } from './jobs/search-console.job.mts';
export { SEO_BACKFILL_USAGE, seoBackfill, type SeoBackfillOptions } from './commands/seo-backfill.mts';
export {
  SEARCH_CONSOLE_AREA,
  SEARCH_CONSOLE_CAPABILITIES,
  SEARCH_CONSOLE_SPEC_VERSION,
  type SearchConsoleDriver,
  type SearchConsoleReport,
  type SearchConsoleRow,
  type SearchConsoleSite,
  type SearchConsoleWindow,
} from './drivers/search-console/contract.mts';
export { FAKE_DAY, FakeSearchConsole, fakeSearchConsoleConfig } from './drivers/search-console/fake.mts';
export { BingSearchConsole, bingDay, bingSearchConsoleConfig, type BingSearchConsoleConfig, bingSiteUrl } from './drivers/search-console/bing.mts';
export { GoogleSearchConsole, googleSearchConsoleConfig, type GoogleSearchConsoleConfig } from './drivers/search-console/google.mts';
export { YandexSearchConsole, yandexSearchConsoleConfig, type YandexSearchConsoleConfig } from './drivers/search-console/yandex.mts';
export { getSeoPages, getSeoQueries, seoPagesSchema, seoQueriesSchema } from './http/seo.mts';
export { audienceCommand, type AudienceCommandOptions } from './commands/backfill.command.mts';
export { audiencePermissions } from './permissions.mts';
export { audienceProvider } from './provider.mts';
export { audienceConsole } from './routes.mts';
export { audienceAcquisitions, audienceSeoPages, audienceSeoQueries, audienceTables } from './schema.mts';
export {
  ACQUISITION_BYS,
  ACQUISITION_MODES,
  type AcquisitionBy,
  type AcquisitionFigures,
  type AcquisitionMode,
  type FigureRow,
  rankRows,
} from './services/acquisition-figures.mts';
export {
  type AcquisitionDeps,
  type AcquisitionRow,
  acquisitionRow,
  AcquisitionService,
  BACKFILL,
  BACKFILL_BATCH,
  type BackfillReport,
  NO_VISITOR,
  sourceInputOf,
} from './services/acquisitions.mts';
export { AnswerCache, type AnswerCacheOptions } from './services/answer-cache.mts';
export { type AudienceDeps, AudienceService, DEVICES_SNAPSHOT, LANGUAGES_SNAPSHOT, REACH_SNAPSHOT, SNAPSHOT_EVERY_MS, type Tenants } from './services/audience.mts';
export { type Classified, type ClassifyOptions, classifySource, NO_FACTS, type ProductMatch, type SourceInput, type SourceRule } from './services/classify.mts';
export { DEVICE_GROUPS, DEVICE_ROWS, type DeviceGroup } from './services/device-groups.mts';
export type { DeviceFigures } from './services/device-figures.mts';
export { GEO_METRICS, type GeoFigures, type GeoMetric, UNKNOWN_COUNTRY } from './services/geo-figures.mts';
export {
  hostOf,
  inAppOf,
  isOwnHost,
  type KnownSite,
  PAID_CLICK_IDS,
  registrableDomain,
  SEARCH_ENGINES,
  SOCIAL_NETWORKS,
  siteForAlias,
  siteForHost,
  withExtraHosts,
} from './services/hosts.mts';
export { INTERFACE, type LanguageFigures } from './services/language-figures.mts';
export { trackActiveDay } from './services/listeners.mts';
export { type ModulesOn, type NotifyFacts, notifyFacts } from './services/peers.mts';
export { type AudienceRange, RANGES, rangeWindow, type RangeWindow } from './services/ranges.mts';
export { REACH_CHANNELS, type ReachChannel, type ReachCounts, TELEGRAM_STATES, type TelegramState } from './services/reach-figures.mts';
export { ACQUISITIONS_SOURCE, ACTIVE_DAYS_SOURCE, ACTIVE_EVENT, acquisitionsSource, activeDaysSource } from './services/stat-sources.mts';
export { requestTenants } from './services/tenant-scope.mts';
export { audienceUserFilters } from './services/user-filters.mts';
export { type SeoDeps, type SeoRequest, SeoService, type SeoView } from './services/seo.mts';
export { SearchConsoleManager } from './services/seo-drivers.mts';
export {
  SEO_PAGE_MAX,
  SEO_RANGES,
  type SeoFigures,
  type SeoPageRow,
  type SeoPagesAnswer,
  type SeoQueriesAnswer,
  type SeoQuery,
  type SeoQueryRow,
  type SeoRange,
  seoPages,
  seoQueries,
} from './services/seo-figures.mts';
export { oneRowPerKey, type SearchConsoleSites, SeoImport, type SeoImportDeps, type SeoImportFailure, type SeoImportOptions, type SeoImportReport, upsertSeoRows } from './services/seo-import.mts';
export { type SecretReader, secretReader } from './services/seo-secrets.mts';
export { inWindow, lastDays, siteHost, utcDay, windowDays } from './services/seo-window.mts';
export { SourceRuleRegistry } from './services/source-rules.mts';
export { ACQUISITIONS, AUDIENCE, AUDIENCE_MODULES, AUDIENCE_SOURCES, SEARCH_CONSOLES, SEO } from './tokens.mts';

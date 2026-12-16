// The public API of @launchwrighthq/analytics.
export { type AnalyticsConfig, analyticsConfig } from './config.mts';
export {
  type AdPixelDriver,
  PIXEL_SPEC_VERSION,
  type PixelCapability,
  type PixelEvent,
  type PixelRequest,
  type PixelResult,
  type PixelUser,
} from './drivers/pixel/contract.mts';
export { analyticsCommand, type AnalyticsCommandOptions } from './commands/analytics.command.mts';
export {
  type Ga4Capability,
  type Ga4Driver,
  type Ga4DriverResult,
  type Ga4Endpoint,
  type Ga4HttpRequest,
  type Ga4Request,
  GA4_SPEC_VERSION,
  type Ga4ValidationMessage,
} from './drivers/ga4/contract.mts';
export { FakeGa4Driver, fakeGa4Config, type FakeGa4Sent } from './drivers/ga4/fake.mts';
export { type MeasurementProtocolConfig, measurementProtocolConfig, MeasurementProtocolGa4Driver } from './drivers/ga4/measurement-protocol.mts';
export { FakePixelDriver, fakePixelConfig } from './drivers/pixel/fake.mts';
export { type GoogleConfig, googleConfig, GooglePixelDriver } from './drivers/pixel/google.mts';
export { type MetaCapiConfig, metaCapiConfig, MetaCapiPixelDriver } from './drivers/pixel/meta-capi.mts';
export { judgeTiktok, type TiktokConfig, tiktokConfig, TiktokPixelDriver } from './drivers/pixel/tiktok.mts';
export { collectGa4, type Ga4CollectBody, ga4CollectBody, ga4CollectRoutes, GA4_COLLECT_ROUTE } from './http/ga4-collect.mts';
export { type AnalyticsJob, type RollupPayload, rollupJob, rollupPayload } from './jobs/rollup.job.mts';
export { analyticsProvider } from './provider.mts';
export {
  analyticsDirtyHours,
  analyticsEvents,
  analyticsRollups,
  analyticsRollupState,
  analyticsSnapshots,
  analyticsStatBuckets,
  analyticsTables,
} from './schema/index.mts';
export { AnalyticsService, type AnalyticsDeps } from './services/analytics.mts';
export { CacheCounters, WINDOW_MS } from './services/counters.mts';
export {
  GA4_MAX_AGE_MS,
  type Ga4JobPayload,
  type Ga4SendContext,
  type Ga4SendEvent,
  type Ga4SendResult,
  Ga4Service,
  type Ga4ServiceDeps,
  type Ga4SkipReason,
  type Ga4TagResult,
} from './services/ga4.mts';
export {
  CLIENT_ID_COOKIE,
  consentOf,
  cookieClientId,
  type CookieSource,
  gaClientId,
  parseStreamCookie,
  requestCookie,
  type StreamSession,
  streamCookieName,
} from './services/ga4-cookies.mts';
export { type Ga4DriverDeps, Ga4DriverManager } from './services/ga4-drivers.mts';
export { checkGa4Routing, explicitVia, resolveVia } from './services/ga4-routing.mts';
export { firstSession, Ga4Sessions, SESSION_COUNT_TTL_MS, SESSION_IDLE_MS } from './services/ga4-sessions.mts';
export { type MpBody, type MpConsent, type MpEvent, type MpUserProperty } from './services/ga4-wire.mts';
export { AdPixelManager, type PixelManagerDeps, type PixelsConfig } from './services/pixels.mts';
export { normalEmail, phoneDigits, phoneE164, sha256 } from './services/pixel-wire.mts';
export { analyticsFoldHook, type FoldHookOptions, type FoldPayload, foldPayload, moveEvents } from './services/fold.mts';
export { CachePresence } from './services/presence.mts';
export { dropEmptyExposures, type RetireOutcome } from './services/retire.mts';
export { bucketCeil, bucketStart } from './services/rollups.mts';
export { type Snapshot, type SnapshotSpec, SnapshotStore, STALE_CADENCES } from './services/snapshots.mts';
export {
  BACKFILL_DAYS,
  DAY_MS,
  eventsSource,
  floorHour,
  HOUR_MS,
  RollupEngine,
  type RollupReport,
  type RollupSource,
  runsOf,
  type StatPoint,
  type StatQuery,
  statRow,
  type StatWindow,
  TRAILING_HOURS,
} from './services/stats.mts';
export type {
  Actor,
  Analytics,
  Bucket,
  CounterOptions,
  Counters,
  CounterWindow,
  Presence,
  PresenceEntry,
  PresenceSlot,
  PropsSchema,
  RollupResult,
  SeriesPoint,
  SeriesQuery,
  TrackedEvent,
  TrackedRow,
} from './services/types.mts';
export { AD_PIXELS, ANALYTICS, GA4, SNAPSHOTS, STATS } from './tokens.mts';

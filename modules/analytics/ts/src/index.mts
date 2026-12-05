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
export { FakePixelDriver, fakePixelConfig } from './drivers/pixel/fake.mts';
export { type GoogleConfig, googleConfig, GooglePixelDriver } from './drivers/pixel/google.mts';
export { type MetaCapiConfig, metaCapiConfig, MetaCapiPixelDriver } from './drivers/pixel/meta-capi.mts';
export { judgeTiktok, type TiktokConfig, tiktokConfig, TiktokPixelDriver } from './drivers/pixel/tiktok.mts';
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
  PropsSchema,
  RollupResult,
  SeriesPoint,
  SeriesQuery,
  TrackedEvent,
  TrackedRow,
} from './services/types.mts';
export { AD_PIXELS, ANALYTICS, SNAPSHOTS, STATS } from './tokens.mts';

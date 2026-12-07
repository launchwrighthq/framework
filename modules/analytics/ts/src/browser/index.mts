// The public API of @launchwrighthq/analytics/browser: GA4, a consent store and
// the ad pixel loaders that share one `eventId` with the server pixels. It imports no Node module;
// of the kernel it imports the error class only.
export {
  CONSENT_COOKIE,
  type ConsentOptions,
  type ConsentPurpose,
  type ConsentState,
  type ConsentStorage,
  type ConsentStore,
  type ConsentValue,
  createConsentStore,
  formatConsentCookie,
  googleConsent,
} from './services/consent.mts';
export {
  type AnalyticsCampaign,
  type AnalyticsOptions,
  forgetAnalyticsUser,
  GTAG_SRC,
  initAnalytics,
  measurementId,
  pageView,
  redactAddress,
  resetAnalytics,
  SECRET_PARAMS,
  setAnalyticsUser,
  track,
} from './services/gtag.mts';
export { COLLECT_PATH, type CollectBody } from './services/collect.mts';
export { PARTYTOWN_LIB } from './services/loader.mts';
export { NAVIGATION_SETTLE_MS, onNavigation, watchPageViews } from './services/navigation.mts';
export { READY_TIMEOUT_MS, whenAnalyticsReady } from './services/ready.mts';
export { IDLE_FALLBACK_MS, IDLE_TIMEOUT_MS, releaseAnalytics, START_CEILING_MS } from './services/start.mts';
export { type AnalyticsTag, type AnalyticsTimers, type AnalyticsTransport, type WebVitalsApi, type WebVitalsMetric } from './services/state.mts';
export {
  createPixels,
  GOOGLE_ADS_LAYER,
  GOOGLE_TAG_SRC,
  META_PIXEL_SRC,
  newEventId,
  type PixelConversion,
  type Pixels,
  type PixelsOptions,
  TIKTOK_PIXEL_SRC,
} from './services/pixels.mts';

// The public API of @launchwrighthq/analytics/browser: GA4, a consent store and
// the ad pixel loaders that share one `eventId` with the server pixels. It imports no Node module
// and no kernel code.
export {
  type ConsentOptions,
  type ConsentPurpose,
  type ConsentState,
  type ConsentStorage,
  type ConsentStore,
  type ConsentValue,
  createConsentStore,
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

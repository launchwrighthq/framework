// The public API of @launchwrighthq/analytics/ga4: the GA4 event catalogue, the config schema
// of `analytics.ga4` and its public settings. It imports no Node module and no DOM module, so
// the browser and the server import it.
export { z } from 'zod';
export {
  GA4_COLLECT_PATH,
  GA4_DEFAULT_TAG,
  GA4_ENDPOINT,
  GA4_LOADERS,
  GA4_MODES,
  GA4_STARTS,
  GA4_SURFACES,
  GA4_TAG_KINDS,
  type Ga4Campaign,
  type Ga4Config,
  ga4Config,
  type Ga4Loader,
  type Ga4Mode,
  type Ga4Start,
  type Ga4Surface,
  ga4SurfaceLoader,
  type Ga4Tag,
  type Ga4TagConfig,
  ga4TagConfig,
  type Ga4TagKind,
  ga4Tags,
} from './config.mts';
export { type Ga4CspOptions, type Ga4CspSources, ga4CspSources } from './services/csp.mts';
export { ga4Events, type Ga4Item, ga4Item, type Ga4RecommendedEvents, ga4WebVitals, WEB_VITALS_METRICS } from './events.mts';
export {
  checkGa4EventName,
  checkGa4Params,
  type Ga4CheckOptions,
  type Ga4Event,
  type Ga4Params,
  type Ga4ParamsSchema,
  Ga4Registry,
  ga4Registry,
  type Ga4Via,
  defineGa4Event,
  GA4_LIMITS,
  GA4_LONG_VALUES,
  GA4_RESERVED_NAMES,
  GA4_RESERVED_PREFIXES,
  GA4_VIAS,
} from './services/catalogue.mts';
export {
  GA4_SETTINGS_PART,
  type Ga4PageSettings,
  ga4PageSettings,
  type Ga4PublicSettings,
  type Ga4PublicTag,
  ga4PublicSettings,
  type Ga4SurfaceSettings,
  PAGE_PAYLOAD_ID,
  readGa4Settings,
} from './services/settings.mts';

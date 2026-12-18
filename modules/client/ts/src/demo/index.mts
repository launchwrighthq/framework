// @launchwrighthq/client/demo: the browser side of a static demo build and of a Lab frame. It
// emulates the web, PWA and Telegram hosts from the query and draws their chrome, answers the API
// from recorded fixtures, draws the demo banner and adds the UI elements pages. It imports no UI
// library and no Node module.
export { drawTelegramBackButton, type DrawnBackButton, HOST_TOP_VAR, TELEGRAM_BAR_ATTR, TELEGRAM_BAR_HEIGHT, type TelegramBarOptions } from './services/back-button.mts';
export { type BannerLink, DEMO_BANNER_ATTR, DEMO_BANNER_TEXT, DEMO_DOCS_URL, mountDemoBanner } from './services/banner.mts';
export { type DemoRouteOptions, isApiCall, routeDemoFetch } from './services/fetch.mts';
export { browserFacts, demoPayload, type DemoPayloadOptions, demoRoutes, writeDemoPayload } from './services/payload.mts';
export {
  DEMO_PLATFORMS,
  type DemoTheme,
  fakeTelegramWebApp,
  type FakeWebAppOptions,
  OWN_PLATFORM_PARTS,
  platformFromQuery,
  type PlatformFromQueryOptions,
  type PlatformParts,
  type PlatformQuery,
  platformQuery,
  type TelegramBackButton,
  TELEGRAM_THEMES,
} from './services/platform.mts';
export { drawPwaStatus, PWA_STATUS_ATTR, PWA_STATUS_HEIGHT, statusColor } from './services/pwa-status.mts';
export { type StartDemoOptions, startDemo, type StartedDemo } from './services/start.mts';
export {
  type ElementFactory,
  groupHref,
  groupOf,
  groupSlug,
  type StoryCase,
  storyCases,
  UI_ELEMENTS_PAGE,
  UI_ELEMENTS_PATH,
  type UiElementGroup,
  uiElementGroups,
  uiElementRoutes,
  type UiElementsOptions,
  uiElementsPage,
  uiElementsPages,
} from './services/ui-elements.mts';

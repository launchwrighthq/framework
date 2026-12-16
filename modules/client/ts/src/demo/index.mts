// @launchwrighthq/client/demo: the browser side of a static demo build and of a Lab frame. It
// emulates the web, PWA and Telegram hosts from the query, answers the API from recorded fixtures,
// draws the demo banner and adds the UI elements pages. It imports no UI library and no Node module.
export { drawTelegramBackButton, type DrawnBackButton, TELEGRAM_BAR_ATTR } from './services/back-button.mts';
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

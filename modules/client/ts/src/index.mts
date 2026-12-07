// The public API of @launchwrighthq/client: the UI-free core. It imports no UI library. The Solid
// adapter is `@launchwrighthq/client/solid`, the React adapter `@launchwrighthq/client/react`.
export {
  CLAIM_PARAM,
  type ClientConfig,
  clientConfig,
  type ClientSettings,
  type ClientSettingsPart,
  settingsOf,
  TELEGRAM_AUTH_PATH,
  withSettingsParts,
} from './config.mts';
export { clientProvider } from './provider.mts';
export { clientRoutes } from './routes.mts';
export { type MismatchReport, mismatchReport, reportHydration } from './http/hydration.mts';
export { CLIENT_DEV_SERVERS, CLIENT_MIN_VERSIONS, CLIENT_SETTINGS, CLIENT_SETTINGS_PARTS, CLIENT_SSR_METRICS } from './tokens.mts';
export { type ApiClientOptions, createApiClient, type GeneratedClientOptions } from './services/api.mts';
export { type ApiToastHooks, type ApiToastOptions, apiToasts } from './services/api-toasts.mts';
export {
  type ArrivalRunner,
  type Continuation,
  CONTINUATION_ROUTE_MAX,
  type ContinuationAction,
  createDeepLinks,
  decodeStartParam,
  type DeepLinkHost,
  type DeepLinks,
  encodeStartParam,
  isSameOriginPath,
  START_PARAM_MAX,
} from './services/deep-links.mts';
export { type FakeCall, fakeError, type FakeHandler, type FakeTransport, fakeTransport } from './services/fake-transport.mts';
export {
  INSTALLED_KEY,
  type InstallAgent,
  type InstallEnv,
  type InstallPlatform,
  installPlatform,
  type InstallPrompt,
  type InstallState,
  type InstallStep,
  installSteps,
  IOS_SAFARI_MODERN_FROM,
  iosMajorVersion,
  isIos,
  watchInstallPrompt,
} from './services/install.mts';
export { NOTIFY_PUSH_PATH, PUSH_COOLOFF_MS, PUSH_DISMISSED_KEY, type PushAsk, pushAsk, type PushAskEnv, type PushAskOptions } from './services/push-ask.mts';
export { reloadOnStaleBundle, STALE_RELOAD_KEY, STALE_SETTLED_MS, type StaleBundle, type StaleBundleEnv } from './services/stale-bundle.mts';
export { devLaunchScript, type DevTelegramHostOptions, devTelegramHost, type DevTelegramUser, fakeInitData, fakeLaunchHash, signInitData } from './services/dev-telegram.mts';
export {
  bearerFetch,
  type BearerFetchOptions,
  DEVICE_KEY_NAME,
  deviceHeaders,
  deviceKey,
  deviceTimezone,
  type KeyStore,
  memoryStore,
  type PlatformTraits,
  rememberSession,
  reportDevice,
  type ReportOptions,
  resetDeviceReport,
  SESSION_TOKEN_NAME,
  sessionTokenStore,
  surfaceOf,
  usesBearer,
  webStorageStore,
} from './services/device.mts';
export {
  type ClientRoute,
  escapeHtml,
  headHtml,
  inlineScript,
  mergeHead,
  nonceAttr,
  type PageContent,
  type PagePayload,
  PAYLOAD_ID,
  readPayload,
  ROOT_ID,
  serializeJson,
} from './services/document.mts';
export { collectedCookies, FORWARDED_HEADERS, type InProcessCall, inProcessApi, inProcessApiFetch } from './services/in-process-api.mts';
export { REQUEST_SCOPE_KEY, requestState } from './services/request-state.mts';
export { runInRequestScope } from './services/request-scope.mts';
export { MOBILE_HINT, serverFacts } from './services/server-facts.mts';
export { createServerRenderer, type ServerEntryModule, type ServerEntryOptions } from './services/server-entry.mts';
export {
  bindPageRenderers,
  type BindPageRenderersOptions,
  clientRoutesOf,
  type CreateDevSsr,
  type DevServers,
  type DevSsrHandle,
} from './services/ssr-binding.mts';
export {
  bindSsrMetrics,
  HYDRATION_MISMATCH_METRIC,
  type RenderSample,
  sinkMetrics,
  SSR_DURATION_METRIC,
  SSR_PAYLOAD_METRIC,
  type SsrMetrics,
  type SsrMetricSink,
} from './services/ssr-metrics.mts';
export { type DocumentTemplate, type FilledTemplate, fillTemplate, FRAMEWORK_TEMPLATE, SSR_MARKERS, splitTemplate, type TemplateFill } from './services/template.mts';
export {
  ClientApiError,
  type ClientErrorKind,
  type ClientFetchOptions,
  createClientFetch,
  CSRF_COOKIE,
  CSRF_HEADER,
  type FetchFn,
  kindOf,
  readCookie,
  responseError,
  retryAfterSeconds,
  toClientError,
} from './services/fetch.mts';
export {
  consoleReporter,
  firstDifference,
  firstLineOf,
  type HydrationMismatch,
  type HydrationReport,
  HYDRATED_MARK,
  HYDRATION_REPORT_PATH,
  isDev,
  markHydrated,
  mismatchError,
  type MismatchReporter,
  mismatchSink,
  type MismatchSinkOptions,
  prepareClient,
  type PreparedClient,
  reportMismatch,
  sendHydrationReport,
  type StartClientOptions,
  type StartedClient,
  visibleText,
} from './services/hydration.mts';
export {
  type CatalogCache,
  type CatalogPayload,
  type ClientI18n,
  type ClientI18nOptions,
  createCatalogCache,
  createClientI18n,
  type PageI18nOptions,
  type Translate,
} from './services/i18n.mts';
export { type MiniApp, miniAppShell, type MiniAppShellOptions, startMiniApp, type StartMiniAppOptions, TELEGRAM_SDK_URL } from './services/mini-app.mts';
export {
  head,
  type HeadArgs,
  type HeadFn,
  type HeadTags,
  type LoadArgs,
  type Loader,
  loader,
  type LoaderData,
  notFound,
  type PageMap,
  type PageModule,
  type PageProps,
  PageSignal,
  type PageSource,
  type RawApi,
  redirect,
  resolvePage,
  type RootModule,
  runLoader,
} from './services/page.mts';
export {
  detectPlatform,
  type HapticKind,
  isStandalone,
  type LaunchUser,
  NO_INSETS,
  type Platform,
  platform,
  type PlatformName,
  resetPlatform,
  type SafeAreaInsets,
  setPlatform,
  webPlatform,
} from './services/platform.mts';
export {
  base64UrlToBytes,
  buildManifest,
  claimSession,
  type ManifestBrand,
  type ManifestIcon,
  type ManifestOptions,
  manifestResponse,
  type PushOptions,
  pwaPlatform,
  subscribePush,
  takeSessionClaim,
  type WebAppManifest,
  withClaim,
} from './services/pwa.mts';
export {
  assertQaPersona,
  personaInUrl,
  qaAccountId,
  qaBootScript,
  QA_DEV_MARKER,
  qaLaunchUser,
  QA_PERSONA_PARAM,
  type QaPersonaCheck,
  QA_PERSONA_PATH,
  type QaSessionAnswer,
  type QaSessionProblem,
  qaSessionProblem,
  QA_SESSION_PATH,
  qaTelegramId,
} from './services/qa-persona.mts';
export { QA_STATES_ATTRIBUTE, QA_STATES_PATH, qaStatesPage, type QaStatesOptions } from '@launchwrighthq/qa-engine/states-host';
export {
  fileOf,
  headersText,
  isPublicPage,
  prerender,
  type PrerenderOptions,
  type PrerenderRedirect,
  type PrerenderResult,
  redirectsText,
} from './services/prerender.mts';
export { type BundleStamp, bundleStamp } from './services/bundle-stamp.mts';
export {
  CLIENT_HEADER,
  CLIENT_SURFACES,
  clientHeaderValue,
  type ClientSurface,
  compareVersions,
  createUpdateGate,
  isClientSurface,
  isOutdated,
  minVersionOf,
  OUTDATED_CODE,
  type UpdateGate,
  type UpdateState,
} from './services/client-version.mts';
export { clientRegistrySchema, MIN_VERSION_KEYS, type MinVersionReader, MinVersions, minimumVersion } from './services/min-version.mts';
export {
  createReleaseWatch,
  type NewVersionNoticeProps,
  NOTICE_TEXT,
  NOTIFIED_KEY,
  RELEASE_HEADER,
  type ReleaseState,
  type ReleaseWatch,
  type ReleaseWatchOptions,
} from './services/release.mts';
export {
  assetsFromManifest,
  createPageRenderer,
  type DocumentAssets,
  DOCUMENT_HEADERS,
  pageAssets,
  type PageRendererOptions,
  type ShellProps,
  type StreamAdapter,
  type StreamOptions,
  type ViteManifestChunk,
} from './services/renderer.mts';
export {
  BUILD_MARKER,
  PRECACHE_MARKER,
  type PrecacheOptions,
  precacheServiceWorker,
  serviceWorkerSource,
  type ServiceWorkerOptions,
  stampServiceWorker,
} from './services/service-worker.mts';
export { createStore, type Store, type WritableStore } from './services/store.mts';
export {
  applyTelegramTheme,
  type ChromeColors,
  createTelegramPlatform,
  createTelegramSession,
  isDarkColor,
  type LaunchParams,
  parseInitData,
  readLaunchParams,
  type TelegramPlatform,
  type TelegramSession,
  type TelegramSessionError,
  type TelegramSessionOptions,
  type TelegramSessionState,
  TELEGRAM_THEME_SCRIPT_ID,
  telegramThemeScript,
  telegramWebApp,
  type TelegramWebApp,
} from './services/telegram.mts';
export { chromeColors, nativeTheme } from './services/theme.mts';

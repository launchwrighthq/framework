// @launchwrighthq/partners/client: the typed queries of the app routes of `partners`, with no UI
// framework, and the helper that fires the browser pixels. The app shows its own "Partner
// dashboard" row when `me().partnerConsole` is true. `partnerBotLaunch` posts a Mini App launch
// through a partner bot and captures its referral. The React hooks are in `client/react`.
export {
  type BotLaunchAnswer,
  type BotLaunchInput,
  botLaunchOf,
  type BotLaunchOptions,
  type BotLaunchOutcome,
  type LaunchCapture,
  parseBotLaunch,
  partnerBotLaunch,
  postBotLaunch,
} from './services/bot-launch.mts';
export {
  doorWithHold,
  LandingAnswerError,
  type LandingBlock,
  type LandingCapture,
  type LandingDoor,
  type LandingHold,
  type LandingOffer,
  type LandingPageAnswer,
  type LandingStepAnswer,
  type LandingStepKind,
  parseLandingPage,
} from './services/landing-page.mts';
export {
  type BrowserIdPage,
  browserIdsOf,
  type BrowserIdsOptions,
  type Fbq,
  firePixels,
  type Gtag,
  pageTags,
  type PixelBrowserIds,
  type PixelTags,
  postBrowserIds,
  type TiktokInstance,
  type Ttq,
} from './services/pixels.mts';
export {
  type ConsoleLinkAnswer,
  createPartnersClient,
  type GoalPromptAnswer,
  type PartnerMeAnswer,
  type PartnersClient,
  PartnersClientError,
  type PartnersClientOptions,
  type PartnersFetch,
  parseConsoleLink,
  parseGoalPrompt,
  parsePartnerMe,
  parsePendingPixels,
  type PendingPixel,
  type PendingPixelEvent,
  type PendingPixelsAnswer,
} from './services/queries.mts';

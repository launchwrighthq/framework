// @launchwrighthq/partners/client: the typed queries of the app routes of `partners`, with no UI
// framework. The app shows its own "Partner dashboard" row when `me().partnerConsole` is true.
export {
  type ConsoleLinkAnswer,
  createPartnersClient,
  type PartnerMeAnswer,
  type PartnersClient,
  PartnersClientError,
  type PartnersClientOptions,
  type PartnersFetch,
  parseConsoleLink,
  parsePartnerMe,
} from './services/queries.mts';

// @launchwrighthq/referrals/client: the typed queries of the app routes, the referral capture of a
// page, the share URLs of a token, the rules of link parameters and the Telegram start payload,
// with no UI framework. The React hooks are in `@launchwrighthq/referrals/client/react`.
export { arrivalOf, type CaptureLocation, type CaptureOptions, captureReferral, type TelegramWebAppLike } from './services/capture.mts';
export {
  type AppliedParams,
  applyLinkParams,
  ARRIVAL_PARAMS_MAX,
  arrivalParams,
  type ArrivedParams,
  CLICK_ID_MAX,
  CLICK_KEYS,
  CLICK_PARAM,
  clickIdOfQuery,
  clickIdOfValue,
  isLinkParamName,
  isLinkParamValue,
  LINK_PARAM_NAME_MAX,
  LINK_PARAM_VALUE_MAX,
  type LinkParam,
  type LinkTarget,
  placeholderNames,
  RESERVED_LINK_KEYS,
  VENDOR_CLICK_KEYS,
} from '../services/link-params.mts';
export { PAYLOAD_CODE_MAX, readStartPayload, START_PAYLOAD_MAX, STARTAPP_PAYLOAD_MAX, type StartPayload, startPayloadTemplate, writeStartPayload } from '../services/start-payload.mts';
export {
  type CapturedLink,
  parseCapture,
  parseClaimRewards,
  parseInvite,
  parseInviteCounters,
  parsePerson,
  parseRates,
  parseReferralsPage,
  parseRewards,
  parseTree,
  ReferralsClientError,
} from './services/parse.mts';
export { type ArrivalInput, createReferralsClient, type ReferralsClient, type ReferralsClientOptions, type ReferralsFetch } from './services/queries.mts';
export { type ShareOptions, shareLinks } from './services/share.mts';
export type {
  CaptureAnswer,
  CaptureResult,
  ClaimRewardsAnswer,
  InviteAnswer,
  InviteCountersAnswer,
  InviteOffer,
  KindAmounts,
  PersonAnswer,
  ReferralPerson,
  ReferralRates,
  ReferralsPage,
  ReferralTree,
  RewardLine,
  RewardsAnswer,
  RewardTotal,
  ShareLinks,
  TreeLevel,
  TreePeople,
} from './services/types.mts';

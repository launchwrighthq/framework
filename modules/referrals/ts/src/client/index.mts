// @launchwrighthq/referrals/client: the typed queries of the app routes, the referral capture of a
// page and the share URLs of a token, with no UI framework. The React hooks are in
// `@launchwrighthq/referrals/client/react`.
export { arrivalOf, type CaptureLocation, type CaptureOptions, captureReferral, type TelegramWebAppLike } from './services/capture.mts';
export {
  parseCapture,
  parseClaimRewards,
  parseInvite,
  parseInviteCounters,
  parsePerson,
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
  ReferralsPage,
  ReferralTree,
  RewardLine,
  RewardsAnswer,
  RewardTotal,
  ShareLinks,
  TreeLevel,
} from './services/types.mts';

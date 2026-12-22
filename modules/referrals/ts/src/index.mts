// The public API of @launchwrighthq/referrals.
export { assertNetwork, type NetworkConfig, type ReferralsConfig, referralsConfig, rewardsConfig } from './config.mts';
export {
  type ClaimedPayload,
  type ClaimPayload,
  referralClaimed,
  referralConfirmed,
  referralRejected,
  type RejectedPayload,
  rewardEarned,
  type RewardEarnedPayload,
} from './events.mts';
export { FOLD_TASK, foldTask } from './jobs/fold.job.mts';
export { sweepJob } from './jobs/sweep.job.mts';
export { referralsPermissions } from './permissions.mts';
export { referralsProvider } from './provider.mts';
export { referralsRoutes } from './routes.mts';
export {
  CLAIM_STATES,
  type ClaimRow,
  type ClaimState,
  claims,
  LINK_KINDS,
  type LinkKind,
  links,
  rateHistory,
  referralsTables,
  rewardClaims,
  rewards,
  rewardTotals,
  type SourceHoldState,
  type SourceReversalRow,
  sourceReversals,
} from './schema.mts';
export { AccountClaims, type AccountPair } from './services/account-claims.mts';
export {
  type Arrival,
  type ArrivalReferral,
  botAdapter,
  type CaptureAdapter,
  type HeldReferral,
  landingAdapter,
  parseStartPayload,
  telegramAdapter,
  webAdapter,
} from './services/adapters.mts';
export { type ArrivalContext, type CaptureHook, type CaptureOutcome, CaptureService } from './services/capture.mts';
export { ClaimConfirmation, type ConfirmationDeps } from './services/claim-confirmation.mts';
export { referralsClaimHook } from './services/claim-hook.mts';
export { type ClaimDeps, type ClaimInput, type ClaimOutcome, type ClaimResult, ClaimService, type NewUser } from './services/claims.mts';
export { mintToken, TOKEN_BODY_LENGTH, tokenPattern } from './services/link-token.mts';
export { LINK_DETAILS, type LinkDetailsReader } from './services/link-details.mts';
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
} from './services/link-params.mts';
export { PAYLOAD_CODE_MAX, readStartPayload, START_PAYLOAD_MAX, STARTAPP_PAYLOAD_MAX, type StartPayload, startPayloadTemplate, writeStartPayload } from './services/start-payload.mts';
export { type LinkRow, LinkService } from './services/links.mts';
export { inviteCounters } from './schema.mts';
export { InviteCounterService, type InviteCounts, type InviteStep } from './services/invite-counters.mts';
export { type FoundPerson, PeopleView, type PersonPhotos } from './services/people-view.mts';
export { type Ancestor, type Earner, type Level, type Member, type NetworkDeps, NetworkService } from './services/network.mts';
export { linkedUsers, type LinkSubject } from './services/network-linked.mts';
export { type PaymentReader, type PaymentRecord, RECOVER_TASK, recoverRewards, type RecoveryDeps, type Replay, replayPages } from './services/payment-recovery.mts';
export { type Qualifier, type QualifierContext, signedInQualifier } from './services/qualifiers.mts';
export { type Named, NamedRegistry } from './services/registry.mts';
export { assertRewardKind, moneyRewardKind, type PayoutContext, type RewardKind } from './services/reward-kinds.mts';
export type { RefundedPart } from './services/reward-reversals.mts';
export { type AccrueInput, type HoldOptions, type RewardBase, type RewardDeps, type RewardRow, RewardService, shareOf } from './services/rewards.mts';
export { CLAIM_KEY_MAX, type ClaimRewardsResult, type RewardClaimRow, RewardClaimService } from './services/rewards-claim.mts';
export { FOLD_BATCH, RewardFolder } from './services/rewards-fold.mts';
export { type FoldParts, referralsFoldHook } from './services/rewards-fold-hook.mts';
export { type KindAmounts, type RewardBalance, RewardReader } from './services/rewards-read.mts';
export { FULL_RATE, type RateDeps, type RateRow, RateService } from './services/rewards-rates.mts';
export {
  type DisputedPayment,
  PAYMENT_DISPUTED_EVENT,
  PAYMENT_REFUNDED_EVENT,
  PAYMENT_SETTLED_EVENT,
  paymentBase,
  paymentShareSource,
  type RefundedPayment,
  type SettledPayment,
  type ShareFeed,
  type ShareSource,
} from './services/share-sources.mts';
export { type FraudSignal, freshAccountSignal, linkedAccountSignal, type SignalContext } from './services/signals.mts';
export { assertMove, canMove, MERGED_REASON, type Mover } from './services/states.mts';
export {
  CAPTURE_ADAPTERS,
  CAPTURE_HOOKS,
  FRAUD_SIGNALS,
  PERSON_PHOTOS,
  QUALIFIERS,
  REFERRAL_CAPTURE,
  REFERRAL_CLAIMS,
  REFERRAL_LINKS,
  REFERRAL_NETWORK,
  REFERRAL_RATES,
  REFERRAL_REWARDS,
  REWARD_CLAIMS,
  REWARD_FOLDER,
  REWARD_KINDS,
  REWARD_READER,
  SHARE_SOURCES,
} from './tokens.mts';

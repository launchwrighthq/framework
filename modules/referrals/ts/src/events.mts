// The events of `referrals`. Each one goes through the kernel event bus in the transaction of the
// change: with the `queue` outbox, the event row commits with the change. contracts/events/referrals.json
// lists them. The outbox takes `<module>.<event>` with one dot, so the reward event is `reward_earned`.
import { defineEvent } from '@launchwrighthq/kernel';
import type { ClaimState } from './schema.mts';

export interface ClaimPayload {
  claimId: string;
  tenantId: string;
  inviterId: string;
  inviteeId: string;
  /** The partner link of the claim, or null for the link of a user. */
  partnerLinkId: string | null;
}

export interface ClaimedPayload extends ClaimPayload {
  /** `pending`, or `held` when a fraud signal fired. */
  state: ClaimState;
  signals: string[];
}

export interface RejectedPayload extends ClaimPayload {
  /** The state that the claim left. */
  from: ClaimState;
  reason: string;
  actorId: string;
}

export interface RewardEarnedPayload {
  rewardId: string;
  tenantId: string;
  earnerId: string;
  sourceUserId: string;
  depth: number;
  sourceKind: string;
  sourceId: string;
  kind: string;
  amount: number;
}

/** A new claim: an invitee joined through a link. */
export const referralClaimed = defineEvent<ClaimedPayload>('referrals.claimed');
/** A claim left `pending` for `confirmed`. */
export const referralConfirmed = defineEvent<ClaimPayload>('referrals.confirmed');
/** An operator rejected a claim, or an account merge did: then the reason is `merged` and the actor `system`. */
export const referralRejected = defineEvent<RejectedPayload>('referrals.rejected');
/** An earner got a reward of one source and kind. */
export const rewardEarned = defineEvent<RewardEarnedPayload>('referrals.reward_earned');

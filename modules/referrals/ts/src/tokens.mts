import { token } from '@launchwrighthq/kernel';
import type { CaptureAdapter } from './services/adapters.mts';
import type { CaptureHook, CaptureService } from './services/capture.mts';
import type { ClaimService } from './services/claims.mts';
import type { LinkService } from './services/links.mts';
import type { PersonPhotos } from './services/people-view.mts';
import type { Qualifier } from './services/qualifiers.mts';
import type { NamedRegistry } from './services/registry.mts';
import type { NetworkService } from './services/network.mts';
import type { RewardKind } from './services/reward-kinds.mts';
import type { RewardService } from './services/rewards.mts';
import type { RewardClaimService } from './services/rewards-claim.mts';
import type { RewardFolder } from './services/rewards-fold.mts';
import type { RewardReader } from './services/rewards-read.mts';
import type { RateService } from './services/rewards-rates.mts';
import type { ShareSource } from './services/share-sources.mts';
import type { FraudSignal } from './services/signals.mts';

/** Links: the permanent link of a user, the partner links of another module, and token lookup. */
export const REFERRAL_LINKS = token<LinkService>('referrals.links');

/** Capture: the referral of an arrival into the visitor row, first touch wins. */
export const REFERRAL_CAPTURE = token<CaptureService>('referrals.capture');

/** Claims: the claim at sign-up, the confirm of a partner link, operator moves and the sweep. */
export const REFERRAL_CLAIMS = token<ClaimService>('referrals.claims');

/**
 * The capture adapters. The provider binds the framework adapters that `referrals.capture` turns
 * on; a product registers its own in `register()` or `boot()`.
 */
export const CAPTURE_ADAPTERS = token<NamedRegistry<CaptureAdapter>>('referrals.capture-adapters');

/** The hooks that run on each arrival with a known link. `partners` adds the click of a partner link. */
export const CAPTURE_HOOKS = token<NamedRegistry<CaptureHook>>('referrals.capture-hooks');

/** The fraud signals that run at claim time: `fresh_account`, `linked_account` and the product's. */
export const FRAUD_SIGNALS = token<NamedRegistry<FraudSignal>>('referrals.fraud-signals');

/** The qualifiers of the claims of user links: `signed_in` and the product's. */
export const QUALIFIERS = token<NamedRegistry<Qualifier>>('referrals.qualifiers');

/** The reward kinds: `money` and the product's. A second kind of one name throws at registration. */
export const REWARD_KINDS = token<NamedRegistry<RewardKind>>('referrals.reward-kinds');

/** The share sources: `payment` and the product's. */
export const SHARE_SOURCES = token<NamedRegistry<ShareSource>>('referrals.share-sources');

/** The network: the earners above a user, and the people below a user. */
export const REFERRAL_NETWORK = token<NetworkService>('referrals.network');

/** The photos of the people of a network. No provider binds it: a product that has photos does. */
export const PERSON_PHOTOS = token<PersonPhotos>('referrals.person-photos');

/** The network rates and their history. */
export const REFERRAL_RATES = token<RateService>('referrals.rates');

/** Rewards: accrual and cancel. */
export const REFERRAL_REWARDS = token<RewardService>('referrals.rewards');

/** The fold of new rewards into the totals. */
export const REWARD_FOLDER = token<RewardFolder>('referrals.reward-folder');

/** Reward claims: the payout of the totals to claim, once per retry key. */
export const REWARD_CLAIMS = token<RewardClaimService>('referrals.reward-claims');

/** The reads of rewards: balances by kind, history, and earnings by person and by level. */
export const REWARD_READER = token<RewardReader>('referrals.reward-reader');

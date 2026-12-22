// The wire shapes of the app routes under `/v1/referrals`. The server builds each answer as one of
// these types and the client parses it into the same type, so a renamed field fails to compile on
// both sides. Types only: this file holds no runtime value.

/** The share URL of each framework capture format. Null when the format is off or its address is unknown. */
export interface ShareLinks {
  /** `<origin><path>?ref=<token>`. */
  web: string | null;
  /** The Mini App link with `startapp=<token>`. */
  telegram: string | null;
  /** The bot link with `start=<token>`. */
  bot: string | null;
}

/** The offer that a user took when it joined through a link, as the module of the offer wrote it. */
export interface InviteOffer {
  /** The name of the offer kind. */
  kind: string;
  label: string;
  fields: Record<string, unknown>;
}

/** `GET /v1/referrals/invite`. */
export interface InviteAnswer {
  token: string;
  share: ShareLinks;
  /** The offer that the user took as an invitee, or null for none. */
  offer: InviteOffer | null;
  /** The people of level 1 whose claim is confirmed. */
  joined: number;
  /** The people of level 1 whose claim is still pending. */
  waiting: number;
  opened: number;
  shared: number;
}

/** `POST /v1/referrals/invite/opened` and `/shared`: the two counters after the step. */
export interface InviteCountersAnswer {
  opened: number;
  shared: number;
}

/** Amounts by reward kind, in the stored unit of each kind. */
export type KindAmounts = Record<string, number>;

/**
 * One person of the network of the reader. A friend whose claim is held or rejected reads as
 * pending, so the answer does not give a review away. `id` is the id of the claim of that person, never an account id.
 */
export interface ReferralPerson {
  id: string;
  /** The `id` of the person who invited this one; null when the reader did. */
  parentId: string | null;
  /** 1 is a person the reader invited. */
  depth: number;
  /** The claim of the person, or a claim above it, is not confirmed. */
  pending: boolean;
  /** The display name of the person, or null when the account has none. */
  name: string | null;
  /** The photo that the product gives for the person, or null. */
  photoUrl: string | null;
  /** ISO time of the claim. */
  joinedAt: string;
  /** What the reader earned from this person, live rewards only. */
  earned: KindAmounts;
  /** The value of `earned` in minor units of the `currency` of the answer. */
  valueMinor: number;
}

/** `GET /v1/referrals?depth=&cursor=`. `depth=all` takes every level. */
export interface ReferralsPage {
  /** Null: every level. */
  depth: number | null;
  /** One page by level, then newest claim first. */
  people: ReferralPerson[];
  /** Every person at this depth, or at every level. */
  total: number;
  currency: string;
  /** The cursor of the next page; null on the last page. */
  cursor: string | null;
}

/** One level of the network of the reader. */
export interface TreeLevel {
  depth: number;
  /** The rate of the level in basis points. */
  rate: number;
  people: number;
  /** The people of the level under a claim that is not confirmed. */
  pending: number;
  earned: KindAmounts;
}

/** `GET /v1/referrals/tree`: one entry per level, level 1 first, every level of the rates in force. */
export interface ReferralTree {
  levels: TreeLevel[];
  /** The people, only for `?people=1`. */
  people?: TreePeople;
}

/** The people of the network in columns, one index per person, each inviter before the invited. */
export interface TreePeople {
  /** The ids of `ReferralPerson.id`. */
  ids: string[];
  /** The index of the inviter; -1 under the reader. */
  parent: number[];
  depth: number[];
  pending: boolean[];
  name: Array<string | null>;
  /** What the reader earned from the person, in minor units of `currency`. */
  valueMinor: number[];
  currency: string;
  /** The network holds more than 50,000 people, and the columns stop there. */
  truncated: boolean;
}

/** `GET /v1/referrals/rates`: the rates in force in basis points, level 1 first. It needs no session. */
export interface ReferralRates {
  rates: number[];
}

/** One reward line of the reader. */
export interface RewardLine {
  id: string;
  kind: string;
  /** What refunds left of the reward. A cancelled reward shows its full amount. */
  amount: number;
  /** The value of `amount` in minor units of `currency`; 0 when the kind has no money value. */
  valueMinor: number;
  currency: string | null;
  /** What the source user paid or won, in the unit of the kind. */
  baseAmount: number;
  depth: number;
  sourceKind: string;
  /** The claim id of the source user, as `ReferralPerson.id`; null when no claim names that user. */
  personId: string | null;
  /** The display name of the source user, or null when the account has none. */
  name: string | null;
  createdAt: string;
  cancelled: boolean;
  /** A dispute of the source is open, so the reward cannot be claimed now. */
  held: boolean;
}

/** The folded totals of one reward kind, in its stored unit: `scale` digits below one payout unit. */
export interface RewardTotal {
  kind: string;
  unit: string;
  scale: number;
  earned: number;
  claimed: number;
  cancelled: number;
  /** What an open dispute keeps from a claim. */
  held: number;
  /** `earned - claimed - cancelled - held`. */
  toClaim: number;
  /** The text of `toClaim` for a person. */
  display: string;
  /** False for a kind without a payout writer: it stays to claim. */
  claimable: boolean;
  /** What a claim pays now: the whole payout units of `toClaim`, in the stored unit. */
  payable: number;
}

/** `GET /v1/referrals/people/:id`: one person and the reward lines that the reader got from them. */
export interface PersonAnswer {
  person: ReferralPerson;
  history: RewardLine[];
  /** The currency of `person.valueMinor`. */
  currency: string;
  cursor: string | null;
}

/** `GET /v1/referrals/rewards?cursor=`. */
export interface RewardsAnswer {
  /** One entry per registered kind the reader has a total of. */
  totals: RewardTotal[];
  /** The value of every live reward, in minor units of `currency`. */
  valueMinor: number;
  currency: string;
  /** One page, newest first. */
  history: RewardLine[];
  cursor: string | null;
}

/** `POST /v1/referrals/rewards/claim` `{ key }`. `created` is true only when this call paid; a retried key answers the first claim. */
export interface ClaimRewardsAnswer {
  created: boolean;
  /** The amount paid per kind, in the stored unit of the kind. Empty when nothing was payable. */
  paid: KindAmounts;
  totals: RewardTotal[];
}

/** What a capture did. `captured`: this arrival is the first touch of the visitor. */
export type CaptureResult = 'captured' | 'none' | 'unknown_link' | 'taken';

/** `POST /v1/referrals/capture`. */
export interface CaptureAnswer {
  outcome: CaptureResult;
}

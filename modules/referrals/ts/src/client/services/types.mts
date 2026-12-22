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
 * One person of the network of the reader: a claim that is pending or confirmed, under a chain of
 * such claims. `id` is the id of the claim of that person, never an account id.
 */
export interface ReferralPerson {
  id: string;
  /** 1 is a person the reader invited. */
  depth: number;
  /** The claim of the person, or a claim above it, is still pending. */
  pending: boolean;
  /** The display name of the person, or null when the account has none. */
  name: string | null;
  /** ISO time of the claim. */
  joinedAt: string;
  /** What the reader earned from this person, live rewards only. */
  earned: KindAmounts;
}

/** `GET /v1/referrals?depth=&cursor=`. */
export interface ReferralsPage {
  depth: number;
  /** One page, newest claim first. */
  people: ReferralPerson[];
  /** Every person at this depth. */
  total: number;
  /** The cursor of the next page; null on the last page. */
  cursor: string | null;
}

/** One level of the network of the reader. */
export interface TreeLevel {
  depth: number;
  /** The rate of the level in basis points. */
  rate: number;
  people: number;
  /** The people of the level under a pending claim. */
  pending: number;
  earned: KindAmounts;
}

/** `GET /v1/referrals/tree`: one entry per level, level 1 first, every level of the rates in force. */
export interface ReferralTree {
  levels: TreeLevel[];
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
}

/** `GET /v1/referrals/people/:id`: one person and the reward lines that the reader got from them. */
export interface PersonAnswer {
  person: ReferralPerson;
  history: RewardLine[];
  cursor: string | null;
}

/** `GET /v1/referrals/rewards?cursor=`. */
export interface RewardsAnswer {
  /** One entry per registered kind the reader has a total of. */
  totals: RewardTotal[];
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

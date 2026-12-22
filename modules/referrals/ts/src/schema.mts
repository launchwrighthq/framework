// The tables of `referrals`. Physical names come from the table map. User ids carry no foreign key:
// an account merge moves them in its own transaction.
import { check, col, primaryKey, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { bigint, index, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** The kinds of a link: the permanent link of a user, or a link that another module made for a partner. */
export const LINK_KINDS = ['user', 'partner'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/** The states of a claim. */
export const CLAIM_STATES = ['pending', 'confirmed', 'held', 'rejected'] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];

/**
 * One link. A token never rotates. A user has one live link of kind `user`. After an account merge
 * the kept account also owns the link of the closed one, with `folded_at` set, so an address that
 * was shared before the merge still names the kept account.
 */
export const links = table(
  'referrals',
  'links',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** The link prefix and 10 base62 characters. */
    token: col.text(),
    ownerId: uuid().notNull(),
    /** `user` or `partner`. */
    kind: col.text().default('user'),
    /** The partner link of a `partner` link, an id of the module that made it. Null on a user link. */
    partnerLinkId: uuid(),
    createdAt: col.createdAt(),
    /** Set on a user link that came from a closed account. Its owner has a live link beside it. */
    foldedAt: col.timestamp().nullable(),
    /** The closed account that owned the link before the merge. */
    foldedFrom: uuid(),
  },
  (t) => [
    uniqueIndex('referrals_links_token_unique').on(t.tenantId, t.token),
    uniqueIndex('referrals_links_user_owner_unique').on(t.ownerId).where(sql`kind = 'user' and folded_at is null`),
    index('referrals_links_owner').on(t.ownerId),
    index('referrals_links_partner_link').on(t.partnerLinkId).where(sql`partner_link_id is not null`),
  ],
);

/** One claim per invitee: the UNIQUE on `invitee_id` refuses a second one, also inside a merge that moves two claims. */
export const claims = table(
  'referrals',
  'claims',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    inviterId: uuid().notNull(),
    inviteeId: uuid().notNull(),
    linkToken: col.text(),
    partnerLinkId: uuid(),
    /** `pending`, `confirmed`, `held` or `rejected`. */
    state: col.text().default('pending'),
    /** The names of the fraud signals that fired. A claim with one is `held`. */
    signals: col.json<string[]>().default([]),
    /** The ad click id of the arrival. */
    clickId: text(),
    /** The link parameters of the arrival, by name. */
    params: col.json<Record<string, string>>().nullable(),
    /** The names of the parameters that the link requires and that came empty. */
    paramsMissing: col.json<string[]>().nullable(),
    landingId: text(),
    variant: text(),
    language: text(),
    /** The offer of the link at the arrival, as the module of the offer wrote it. */
    offer: col.json<Record<string, unknown>>().nullable(),
    claimedAt: col.createdAt(),
    /** The time of the last release of a held claim. The claim window counts from it when it is later than `claimed_at`. */
    releasedAt: col.timestamp().nullable(),
    /** Set when the claim leaves `pending` or `held`. */
    settledAt: col.timestamp().nullable(),
    /**
     * The time of the last merge of accounts that touched the claim. No row says which of the two
     * accounts made an earlier payment, so no recovery job earns from one. Null: no merge.
     */
    recoverFrom: col.timestamp().nullable(),
    /** The reason of an operator who rejected the claim. */
    reason: text(),
  },
  (t) => [
    uniqueIndex('referrals_claims_invitee_unique').on(t.inviteeId),
    index('referrals_claims_inviter').on(t.inviterId, t.claimedAt),
    index('referrals_claims_state').on(t.state, t.claimedAt),
    index('referrals_claims_claimed').on(t.claimedAt),
    index('referrals_claims_inviter_click').on(t.inviterId, t.clickId).where(sql`click_id is not null`),
    index('referrals_claims_partner_link').on(t.partnerLinkId, t.claimedAt).where(sql`partner_link_id is not null`),
    index('referrals_claims_params_missing').on(t.inviterId, t.claimedAt).where(sql`params_missing is not null`),
  ],
);

export type ClaimRow = typeof claims.$inferSelect;

/**
 * One earner's reward of one source, per reward kind. The source is the key, so a replay writes
 * nothing. `amount` is in the unit of the kind; `value_minor` is its value in `currency`. The reward
 * is worth `amount - reduced_amount` until `cancelled_at` is set, and it cannot be claimed while
 * `held_at` is set. `counted_reduced` and `counted_held` are what the fold read of the row, so the
 * next fold adds the difference only.
 */
export const rewards = table(
  'referrals',
  'rewards',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    earnerId: uuid().notNull(),
    /** The network member whose event gave the reward. */
    sourceUserId: uuid().notNull(),
    /** The level of the earner above the source user, from 1. */
    depth: col.integer(),
    sourceKind: col.text(),
    sourceId: col.text(),
    kind: col.text(),
    amount: bigint({ mode: 'number' }).notNull(),
    valueMinor: bigint({ mode: 'number' }).notNull().default(0),
    currency: col.currency().nullable(),
    /** What the source user paid or won, in the unit of the kind, for the history line. */
    baseAmount: bigint({ mode: 'number' }).notNull(),
    createdAt: col.createdAt(),
    /** Set when a refund, a lost dispute, a rejected claim or a merge took the unclaimed reward back. */
    cancelledAt: col.timestamp().nullable(),
    /** The part of `amount` that partial refunds took back. */
    reducedAmount: bigint({ mode: 'number' }).notNull().default(0),
    /** Set while a dispute of the source or a held claim of its user is open. */
    heldAt: col.timestamp().nullable(),
    /** Set when the fold job added the row to the totals of its earner. */
    foldedAt: col.timestamp().nullable(),
    /** Set when a cancel, a reduction or a hold changed a folded row. The next fold clears it. */
    refoldAt: col.timestamp().nullable(),
    /** What the fold took of the row so far. A part that the earner had claimed counts too, so no later fold takes it. */
    countedReduced: bigint({ mode: 'number' }).notNull().default(0),
    /** The part of the row that `held` of the totals holds. */
    countedHeld: bigint({ mode: 'number' }).notNull().default(0),
  },
  (t) => [
    uniqueIndex('referrals_rewards_source_unique').on(t.sourceKind, t.sourceId, t.earnerId, t.kind),
    index('referrals_rewards_earner').on(t.earnerId, t.createdAt),
    index('referrals_rewards_earner_source').on(t.earnerId, t.sourceUserId),
    index('referrals_rewards_source_user').on(t.sourceUserId),
    index('referrals_rewards_unfolded').on(t.createdAt).where(sql`folded_at is null`),
    index('referrals_rewards_refold').on(t.refoldAt).where(sql`refold_at is not null`),
    check('referrals_rewards_depth_positive', sql`depth >= 1`),
    check('referrals_rewards_amount_positive', sql`amount > 0`),
    check('referrals_rewards_reduced', sql`reduced_amount between 0 and amount`),
    check('referrals_rewards_counted', sql`counted_reduced between 0 and amount and counted_held between 0 and amount`),
  ],
);

/** A dispute of a source: open, or closed by a decision. A closed one never opens again. */
export type SourceHoldState = 'open' | 'closed';

/**
 * What went back of one reward source, written also when the source has no reward yet. An accrual
 * reads the row in its transaction: a wholly reversed source gives no reward, a partly refunded one
 * gives the reduced reward, and one with an open dispute gives a held reward.
 */
export const sourceReversals = table(
  'referrals',
  'source_reversals',
  {
    tenantId: col.tenantId(),
    /** The source of `referrals.rewards`, such as a payment and its id. */
    sourceKind: col.text(),
    sourceId: col.text(),
    /** Set when the whole source went back. It never clears. */
    reversedAt: col.timestamp().nullable(),
    /** What went back so far of `of_minor`, the size of the source, both in its own minor units. */
    refundedMinor: bigint({ mode: 'bigint' }).notNull().default(sql`0`),
    ofMinor: bigint({ mode: 'bigint' }),
    /** The disputes of the source by their ref. */
    holds: col.json<Record<string, SourceHoldState>>().default({}),
    /** Set when the recovery read a source that gives no reward, such as one whose earners are all partners. The next run skips it. */
    checkedAt: col.timestamp().nullable(),
    updatedAt: col.updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'referrals_source_reversals_pk', columns: [t.tenantId, t.sourceKind, t.sourceId] }),
    check('referrals_source_reversals_refunded', sql`refunded_minor >= 0 and (of_minor is null or refunded_minor <= of_minor)`),
  ],
);

export type SourceReversalRow = typeof sourceReversals.$inferSelect;

/** One row per user and reward kind. The fold, a claim and a merge write it. To claim is `earned - claimed - cancelled - held`. */
export const rewardTotals = table(
  'referrals',
  'reward_totals',
  {
    tenantId: col.tenantId(),
    userId: uuid().notNull(),
    kind: col.text(),
    earned: bigint({ mode: 'number' }).notNull().default(0),
    claimed: bigint({ mode: 'number' }).notNull().default(0),
    /** Cancelled rewards and the reduced parts of others. */
    cancelled: bigint({ mode: 'number' }).notNull().default(0),
    /** What open disputes and held claims keep from a claim. */
    held: bigint({ mode: 'number' }).notNull().default(0),
    /** The time of the last reward that the fold added. */
    earnedAt: col.createdAt(),
  },
  (t) => [
    primaryKey({ name: 'referrals_reward_totals_pk', columns: [t.userId, t.kind] }),
    check('referrals_reward_totals_left_nonnegative', sql`earned - claimed - cancelled - held >= 0`),
    check('referrals_reward_totals_parts_nonnegative', sql`earned >= 0 and claimed >= 0 and cancelled >= 0 and held >= 0`),
  ],
);

/** One press of Claim: the amounts it paid by reward kind. `key` is the retry key of the client. */
export const rewardClaims = table(
  'referrals',
  'reward_claims',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    userId: uuid().notNull(),
    key: col.text(),
    /** The amount paid per reward kind, in the unit of the kind. */
    amounts: col.json<Record<string, number>>().default({}),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex('referrals_reward_claims_user_key_unique').on(t.userId, t.key)],
);

/** The network rates in force from `from_at`. A change appends a row; a past row never changes. */
export const rateHistory = table(
  'referrals',
  'rate_history',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** One rate in basis points per level, level 1 first. */
    rates: col.json<number[]>(),
    fromAt: col.timestamp(),
    /** The operator who set the rates. */
    actorId: text(),
    /** Why the operator changed the rates. Null when the caller gave no reason. */
    reason: text(),
    createdAt: col.createdAt(),
  },
  (t) => [index('referrals_rate_history_from').on(t.tenantId, t.fromAt), check('referrals_rate_history_levels', sql`jsonb_array_length(rates) >= 1`)],
);

/** How often a user opened the invite sheet and handed the link on. The client reports both; nothing checks them. */
export const inviteCounters = table(
  'referrals',
  'invite_counters',
  {
    tenantId: col.tenantId(),
    userId: uuid().notNull(),
    opened: col.integer().default(0),
    shared: col.integer().default(0),
    updatedAt: col.updatedAt(),
  },
  (t) => [primaryKey({ name: 'referrals_invite_counters_pk', columns: [t.userId] }), check('referrals_invite_counters_nonnegative', sql`opened >= 0 and shared >= 0`)],
);

/** Every table of the module, for `createTables` and the schema merge. */
export const referralsTables = [links, claims, rewards, sourceReversals, rewardTotals, rewardClaims, rateHistory, inviteCounters];

export { RELEASED_CLAIMS_SQL } from './schema/claims-upgrade.mts';

// The tables of `partners`. Physical names come from the table map. User ids carry no foreign key:
// an account merge moves them in its own transaction.
import { check, col, table } from '@launchwrighthq/db';
import type { LinkParam, LinkTarget } from '@launchwrighthq/referrals/client';
import { sql } from 'drizzle-orm';
import { bigint, date, foreignKey, index, numeric, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { landingAccessTables } from './schema/landing-access.mts';

export type { LinkParam, LinkTarget } from '@launchwrighthq/referrals/client';

/** The states of a partner. `removed` is history: no command changes the row again. */
export const PARTNER_STATUSES = ['active', 'inactive', 'removed'] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

/** How a partner earns: off, a share of each payment (net of its fee when the payment names one, else the price), or a price per goal. */
export const PAYOUT_MODELS = ['off', 'share', 'cpa'] as const;
/** Which goals of a user a CPA partner earns: each, the first, or the highest. */
export const CPA_RULES = ['each', 'first', 'highest'] as const;

/** One partner: an owner, a slug that never changes, a name, its switches, caps and terms. */
export const partners = table(
  'partners',
  'partners',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** 2 to 31 lower case letters, digits or `-`. It never changes. */
    slug: col.text(),
    name: col.text(),
    /** The user who owns the partner. The owner holds every leaf of the partner console. */
    ownerId: uuid().notNull(),
    /** `active`, `inactive` or `removed`. */
    status: col.text().default('active'),
    /** A partner of the product itself: it never gets offers. */
    house: col.bool().default(false),
    /** The offers switch. Off: the links of the partner give no offer. */
    offersEnabled: col.bool().default(true),
    /** The most offers that the links of the partner give, ever and in any 24 hours. NULL: no cap. */
    offersMax: col.integer().nullable(),
    offersPerDay: col.integer().nullable(),
    broadcastsEnabled: col.bool().default(false),
    paymentsVisible: col.bool().default(false),
    apiEnabled: col.bool().default(false),
    /** The fact kinds that the integrations of the partner may send, goals left out. NULL: every kind. */
    factKinds: col.json<string[]>().nullable(),
    landingBuilder: col.bool().default(false),
    botsEnabled: col.bool().default(false),
    /** The Campaigns pages, the campaign routes and the spend of the partner. */
    campaignsEnabled: col.bool().default(true),
    /** The caps. NULL: the default of config. */
    maxLinks: col.integer().nullable(),
    /** The highest link code that the partner ever got. A purge leaves it, so no later link takes a purged code. */
    lastLinkCode: col.integer().default(0),
    maxDomains: col.integer().nullable(),
    maxIntegrations: col.integer().nullable(),
    maxPostbacks: col.integer().nullable(),
    landingGenerationsPerDay: col.integer().nullable(),
    broadcastsPerDay: col.integer().nullable(),
    /** The API rates per hour by cost class. NULL: the default of config. */
    apiLightPerHour: col.integer().nullable(),
    apiHeavyPerHour: col.integer().nullable(),
    apiWritePerHour: col.integer().nullable(),
    /** The payout terms in force. The terms history keeps each change. */
    payoutModel: col.text().default('off'),
    shareBp: col.integer().default(0),
    cpaRule: col.text().default('each'),
    payoutDays: col.integer().default(30),
    cpaHoldDays: col.integer().default(0),
    /** The smallest payout request in minor units. NULL: the default of config. */
    minRequestMinor: col.money().nullable(),
    currency: col.currency().default('USD'),
    payoutRail: col.text().nullable(),
    payoutAddress: col.text().nullable().personal(),
    /** The user who created the row, or a system name. */
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    removedAt: col.timestamp().nullable(),
  },
  (t) => [
    uniqueIndex('partners_partners_slug_live').on(t.tenantId, t.slug).where(sql`status <> 'removed'`),
    uniqueIndex('partners_partners_owner_live').on(t.tenantId, t.ownerId).where(sql`status <> 'removed'`),
    index('partners_partners_tenant_status').on(t.tenantId, t.status),
    check('partners_partners_status', sql`status in ('active', 'inactive', 'removed')`),
    check('partners_partners_payout_days', sql`payout_days >= 7`),
    check('partners_partners_share_bp', sql`share_bp between 0 and 10000`),
    check('partners_partners_offer_caps', sql`coalesce(offers_max, 1) >= 1 and coalesce(offers_per_day, 1) >= 1`),
  ],
);

/** The members of a partner beside its owner. A user has at most one live row in a tenant. */
export const members = table(
  'partners',
  'members',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    userId: uuid().notNull(),
    /** The leaves of the member, in the order of the leaf registry. */
    permissions: col.json<string[]>().default([]),
    /** The user who added the member. */
    addedBy: col.text(),
    addedAt: col.createdAt(),
    removedAt: col.timestamp().nullable(),
    removedBy: col.text().nullable(),
  },
  (t) => [
    uniqueIndex('partners_members_user_live').on(t.tenantId, t.userId).where(sql`removed_at is null`),
    index('partners_members_partner').on(t.partnerId, t.addedAt),
  ],
);

export type PartnerRow = typeof partners.$inferSelect;
export type MemberRow = typeof members.$inferSelect;


/** The kinds of a ledger line. A line is never deleted, and only its user changes, in a merge of accounts. */
export const LEDGER_KINDS = ['share', 'refund', 'cpa', 'cpa_reversal', 'settlement', 'settlement_return'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** What a share counts from: the payment without its fee, or the price of a payment that names no fee. */
export const BASE_KINDS = ['net', 'price'] as const;
export type BaseKind = (typeof BASE_KINDS)[number];

/** The states of a payout: open until an operator pays it or rejects it. */
export const PAYOUT_STATES = ['pending', 'paid', 'rejected'] as const;
export type PayoutState = (typeof PAYOUT_STATES)[number];

/** The goal prices of a terms version: the price in minor units by goal number. */
export type GoalPrices = Record<string, number>;

/**
 * One version of the payout terms of a partner. A version is in force from `effective_from` until
 * the next one. Earning reads the version in force at the time of the fact, so a change never
 * moves a past line.
 */
export const termsHistory = table(
  'partners',
  'terms_history',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    payoutModel: col.text(),
    shareBp: col.integer(),
    cpaRule: col.text(),
    payoutDays: col.integer(),
    cpaHoldDays: col.integer(),
    minRequestMinor: col.money().nullable(),
    currency: col.currency(),
    goalPrices: col.json<GoalPrices>().default({}),
    payoutRail: col.text().nullable(),
    payoutAddress: col.text().nullable().personal(),
    effectiveFrom: col.timestamp(),
    /** The user who changed the terms. */
    actorId: col.text(),
    reason: col.text().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [index('partners_terms_history_partner').on(t.partnerId, t.effectiveFrom)],
);

/**
 * The ledger of a partner: signed amounts in minor units of the terms currency. The balance is the
 * sum of the lines. A line is available from `available_at`; before it, the line is pending.
 */
export const ledger = table(
  'partners',
  'ledger',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    /** A kind of `LEDGER_KINDS`. */
    kind: col.text(),
    amountMinor: col.money(),
    currency: col.currency(),
    /** The payment of a `share` or `refund` line. */
    paymentId: col.text().nullable(),
    /** The refund or the lost dispute of a `refund` line, as the payment provider names it. Empty on every other line. */
    refundRef: col.text().default(''),
    /**
     * What a `share` or `refund` line counts from, in minor units of `base_currency`: the payment
     * or the refunded part. A bigint, because a coin amount can pass the safe integers. Null on a
     * line without a payment and on a line that was written before the column.
     */
    baseMinor: bigint({ mode: 'bigint' }),
    baseCurrency: col.currency().nullable(),
    /** `net` or `price`. */
    baseKind: col.text().nullable(),
    /** Units of `currency` for one unit of `base_currency`, a decimal. */
    rate: numeric(),
    /** The UTC day of the stored rate, `YYYY-MM-DD`. */
    rateDay: date({ mode: 'string' }),
    /** Where the rate comes from: `identity`, `fixed` or a rate source. */
    rateSource: col.text().nullable(),
    /** The goal of a `cpa` or `cpa_reversal` line. */
    goalNumber: col.integer().nullable(),
    /** The user whose payment or goal earned the line. */
    userId: uuid(),
    /** The payout of a `settlement` or `settlement_return` line. */
    payoutId: uuid(),
    earnedAt: col.timestamp(),
    availableAt: col.timestamp(),
    /** The terms version that priced the line. Null for a settlement line. */
    termsId: uuid(),
    createdAt: col.createdAt(),
  },
  (t) => [
    uniqueIndex('partners_ledger_payment_kind').on(t.paymentId, t.kind, t.refundRef).where(sql`payment_id is not null`),
    uniqueIndex('partners_ledger_goal_user').on(t.partnerId, t.goalNumber, t.userId).where(sql`kind = 'cpa'`),
    uniqueIndex('partners_ledger_goal_reversal').on(t.partnerId, t.goalNumber, t.userId).where(sql`kind = 'cpa_reversal'`),
    uniqueIndex('partners_ledger_payout_kind').on(t.payoutId, t.kind).where(sql`payout_id is not null`),
    index('partners_ledger_partner_available').on(t.partnerId, t.availableAt),
    index('partners_ledger_partner_earned').on(t.partnerId, t.earnedAt),
    check('partners_ledger_kind', sql`kind in ('share', 'refund', 'cpa', 'cpa_reversal', 'settlement', 'settlement_return')`),
    check('partners_ledger_refund_ref', sql`refund_ref = '' or kind = 'refund'`),
    check('partners_ledger_base_kind', sql`base_kind in ('net', 'price')`),
  ],
);

/** The states of a payment dispute. */
export const DISPUTE_STATES = ['open', 'won', 'lost'] as const;
export type DisputeState = (typeof DISPUTE_STATES)[number];

/**
 * The disputes of the payments that earn. While a row is `open`, the ledger lines of its payment
 * are pending, whatever their `available_at`. `won` and `lost` are final: a late `open` changes nothing.
 */
export const paymentDisputes = table(
  'partners',
  'disputes',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    paymentId: col.text(),
    /** The dispute as the payment provider names it. */
    disputeRef: col.text(),
    /** `open`, `won` or `lost`. */
    state: col.text().default('open'),
    openedAt: col.timestamp(),
    decidedAt: col.timestamp().nullable(),
  },
  (t) => [
    uniqueIndex('partners_disputes_payment_ref').on(t.tenantId, t.paymentId, t.disputeRef),
    index('partners_disputes_open').on(t.paymentId).where(sql`state = 'open'`),
    check('partners_disputes_state', sql`state in ('open', 'won', 'lost')`),
  ],
);

/** Why a payment earned no line yet: no stored rate from its currency to the currency of the terms. */
export const UNEARNED_REASONS = ['no_rate'] as const;
export type UnearnedReason = (typeof UNEARNED_REASONS)[number];

/** `waiting` for its reason to end, `earned` with a ledger line, or `closed` because the whole payment went back. */
export const UNEARNED_STATES = ['waiting', 'earned', 'closed'] as const;
export type UnearnedState = (typeof UNEARNED_STATES)[number];

/** The payments that a partner brought and that have no ledger line yet. One row per payment. */
export const unearned = table(
  'partners',
  'unearned',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    userId: uuid().notNull(),
    paymentId: col.text(),
    /** What the share counts from, in minor units of `currency`, the currency of the payment. */
    amountMinor: bigint({ mode: 'bigint' }).notNull(),
    currency: col.currency(),
    /** `net` or `price`: what `amount_minor` is. */
    baseKind: col.text(),
    /** The price of the payment and what went back so far, in minor units of `currency`. */
    priceMinor: bigint({ mode: 'bigint' }).notNull(),
    refundedMinor: bigint({ mode: 'bigint' }).notNull().default(sql`0`),
    /** A reason of `UNEARNED_REASONS`. */
    reason: col.text(),
    /** `waiting`, `earned` or `closed`. */
    state: col.text().default('waiting'),
    /** The time of the settlement: its day names the rate, and its time the terms. */
    settledAt: col.timestamp(),
    createdAt: col.createdAt(),
    /** Set when the row leaves `waiting`. */
    resolvedAt: col.timestamp().nullable(),
  },
  (t) => [
    uniqueIndex('partners_unearned_payment').on(t.tenantId, t.paymentId),
    index('partners_unearned_partner').on(t.partnerId, t.state, t.settledAt),
    index('partners_unearned_waiting').on(t.settledAt).where(sql`state = 'waiting'`),
    index('partners_unearned_user').on(t.userId),
    check('partners_unearned_state', sql`state in ('waiting', 'earned', 'closed')`),
    check('partners_unearned_reason', sql`reason in ('no_rate')`),
    check('partners_unearned_base_kind', sql`base_kind in ('net', 'price')`),
    check('partners_unearned_amounts', sql`amount_minor >= 0 and price_minor >= amount_minor and refunded_minor between 0 and price_minor`),
  ],
);

/**
 * One payout request of a partner: the whole available balance to the wallet of the terms. The
 * request queue of `approvals` decides it. A partner has one `pending` payout at most.
 */
export const payouts = table(
  'partners',
  'payouts',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    /** The approval request that decides the payout. */
    requestId: uuid(),
    amountMinor: col.money(),
    currency: col.currency(),
    rail: col.text(),
    address: col.text().personal(),
    /** `pending`, `paid` or `rejected`. */
    state: col.text().default('pending'),
    requestedBy: col.text(),
    requestedAt: col.timestamp(),
    decidedBy: col.text().nullable(),
    decidedAt: col.timestamp().nullable(),
    /** The transaction of a paid payout on its rail. */
    txHash: col.text().nullable(),
    note: col.text().nullable(),
    reason: col.text().nullable(),
  },
  (t) => [
    uniqueIndex('partners_payouts_open').on(t.partnerId).where(sql`state = 'pending'`),
    uniqueIndex('partners_payouts_tx').on(t.rail, t.txHash).where(sql`tx_hash is not null`),
    index('partners_payouts_partner').on(t.partnerId, t.requestedAt),
    check('partners_payouts_state', sql`state in ('pending', 'paid', 'rejected')`),
    check('partners_payouts_amount', sql`amount_minor > 0`),
  ],
);

export type TermsRow = typeof termsHistory.$inferSelect;
export type LedgerRow = typeof ledger.$inferSelect;
export type PayoutRow = typeof payouts.$inferSelect;
export type PaymentDisputeRow = typeof paymentDisputes.$inferSelect;
export type UnearnedRow = typeof unearned.$inferSelect;

/** The money tables: terms versions, ledger lines, payouts, disputes and the payments that wait. */
export const moneyTables = [termsHistory, ledger, payouts, paymentDisputes, unearned];

/** The kinds of a partner link. `landing` and `bot` links come with landings and custom bots. */
export const TRACKING_LINK_KINDS = ['direct', 'landing', 'bot'] as const;
export type TrackingLinkKind = (typeof TRACKING_LINK_KINDS)[number];

/** The offer of a link: an offer kind of the product and its fields. */
export interface LinkOffer {
  kind: string;
  fields: Record<string, unknown>;
  /** The most users who take the offer through this link. Null: no cap. */
  limit: number | null;
}

/** The goal prompt of a link: what the app asks of a user who arrived through it. */
export interface LinkGoalPrompt {
  /** `pwa` (install the app), `email` (add an email) or `telegram` (connect Telegram). */
  ask: 'pwa' | 'email' | 'telegram';
  /** The most prompts a day. */
  perDay: number;
  /** The rank among the prompts of the app; lower asks first. */
  rank: number;
  /** The prompt waits until a usage counter of the product reaches `atLeast`. */
  gate: { counter: string; atLeast: number } | null;
}

/**
 * One tracking link of a partner. Its referral token is a link of kind `partner` of `referrals`,
 * so a claim through it names this row. `code` counts the links of a partner from 1.
 */
export const links = table(
  'partners',
  'links',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    code: col.integer(),
    /** 1 to 40 characters. */
    name: col.text(),
    /** `direct`, `landing` or `bot`. It never changes. */
    kind: col.text().default('direct'),
    /** The token of the link of `referrals`. */
    token: col.text(),
    target: col.json<LinkTarget>().nullable(),
    offer: col.json<LinkOffer>().nullable(),
    goalPrompt: col.json<LinkGoalPrompt>().nullable(),
    params: col.json<LinkParam[]>().default([]),
    /** The user who made the link, or a system name. */
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    /** Set while the link is deleted. Restore clears it. */
    archivedAt: col.timestamp().nullable(),
  },
  (t) => [
    uniqueIndex('partners_links_code').on(t.partnerId, t.code),
    uniqueIndex('partners_links_token').on(t.tenantId, t.token),
    index('partners_links_partner').on(t.partnerId, t.createdAt),
    check('partners_links_kind', sql`kind in ('direct', 'landing', 'bot')`),
    check('partners_links_code_positive', sql`code >= 1`),
  ],
);

/**
 * The facts of a partner: one row per partner, user, kind and subject. The subject is a payment
 * id, `k:<click id>`, `b:<lease>`, a content key, `v:<visitor>:<link>` for a visitor with no user,
 * or empty. A fact without a user is a click of a visitor. The unique keys make each write
 * idempotent: a second write of one fact inserts nothing.
 */
export const facts = table(
  'partners',
  'events',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    userId: uuid(),
    kind: col.text(),
    subject: col.text().default(''),
    /** The link of the fact: the link of the claim of the user, or the link of a click. */
    linkId: uuid(),
    payload: col.json<Record<string, unknown>>().default({}),
    createdAt: col.createdAt(),
  },
  (t) => [
    uniqueIndex('partners_events_user_key').on(t.partnerId, t.userId, t.kind, t.subject).where(sql`user_id is not null`),
    uniqueIndex('partners_events_visitor_key').on(t.partnerId, t.kind, t.subject).where(sql`user_id is null`),
    uniqueIndex('partners_events_click_key').on(t.partnerId, t.kind, t.subject).where(sql`subject like 'k:%'`),
    index('partners_events_partner').on(t.partnerId, t.createdAt),
    index('partners_events_partner_kind').on(t.partnerId, t.kind, t.createdAt),
    index('partners_events_user').on(t.userId, t.partnerId),
    index('partners_events_link').on(t.linkId, t.createdAt).where(sql`link_id is not null`),
    index('partners_events_paid_subject').on(t.tenantId, t.subject).where(sql`kind = 'user.paid'`),
  ],
);

/** The condition of a goal: a goal condition of the registry and its parameters. */
export interface GoalConditionValue {
  kind: string;
  params: Record<string, unknown>;
}

/**
 * The numbered goals of a partner. A met goal writes the fact `goal.<number>` and sets `locked_at`:
 * after the first fact only its name changes. A goal with a price in the terms in force is locked
 * for the partner too; the terms hold that, not `locked_at`. A removed met goal keeps its row with
 * `removed_at`.
 */
export const goals = table(
  'partners',
  'goals',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    number: col.integer(),
    /** 1 to 40 characters. */
    name: col.text(),
    condition: col.json<GoalConditionValue>(),
    lockedAt: col.timestamp().nullable(),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    removedAt: col.timestamp().nullable(),
  },
  (t) => [uniqueIndex('partners_goals_number').on(t.partnerId, t.number), check('partners_goals_number_positive', sql`number >= 1`)],
);

export type LinkRow = typeof links.$inferSelect;
export type FactRow = typeof facts.$inferSelect;
export type GoalRow = typeof goals.$inferSelect;

/** The tables of links, facts and goals. */
export const growthTables = [links, facts, goals];

/** The types of an integration: signed postbacks, the three pixel networks, and a test sink. */
export const INTEGRATION_TYPES = ['postbacks', 'meta', 'tiktok', 'google', 'test'] as const;
export type IntegrationType = (typeof INTEGRATION_TYPES)[number];

/**
 * One integration of a partner: where its facts leave. `settings` holds the vendor ids and the
 * event map of a pixel type, never a credential. `credential` is the signing secret of a postbacks
 * integration or the token of a pixel type, sealed with the AAD `partners.integrations:<id>`. A
 * removed integration keeps its row for the delivery log.
 */
export const integrations = table(
  'partners',
  'integrations',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    type: col.text(),
    /** 1 to 40 characters. */
    name: col.text(),
    /** True: every link of the partner. False: the links of `partners.integration_links`. */
    allLinks: col.bool().default(true),
    settings: col.json<Record<string, unknown>>().default({}),
    credential: col.text().nullable(),
    active: col.bool().default(true),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    removedAt: col.timestamp().nullable(),
  },
  (t) => [
    index('partners_integrations_partner').on(t.partnerId, t.createdAt),
    check('partners_integrations_type', sql`type in ('postbacks', 'meta', 'tiktok', 'google', 'test')`),
  ],
);

/** The links that an integration covers when it does not cover all of them. */
export const integrationLinks = table(
  'partners',
  'integration_links',
  { id: col.id(), tenantId: col.tenantId(), integrationId: uuid().notNull(), linkId: col.ref(() => links.id, { onDelete: 'cascade' }) },
  (t) => [uniqueIndex('partners_integration_links_pair').on(t.integrationId, t.linkId), index('partners_integration_links_link').on(t.linkId)],
);

/** The goals that an integration reports. A goal that is the only goal of an integration stays. */
export const integrationGoals = table(
  'partners',
  'integration_goals',
  { id: col.id(), tenantId: col.tenantId(), integrationId: uuid().notNull(), goalId: uuid().notNull() },
  (t) => [uniqueIndex('partners_integration_goals_pair').on(t.integrationId, t.goalId), index('partners_integration_goals_goal').on(t.goalId)],
);

/** One parameter of a postback: a field of the fact, a fixed value, a value per event, or a link parameter. */
export type PostbackParam =
  | { name: string; source: 'field'; field: string }
  | { name: string; source: 'value'; value: string }
  | { name: string; source: 'map'; map: Record<string, string> }
  | { name: string; source: 'param'; param: string };

export const POSTBACK_METHODS = ['GET', 'POST'] as const;
export type PostbackMethod = (typeof POSTBACK_METHODS)[number];

/** One address of a postbacks integration. The URL can hold a token of the receiver: no log holds it. */
export const postbacks = table(
  'partners',
  'postbacks',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    integrationId: uuid().notNull(),
    method: col.text(),
    url: col.text(),
    /** True: every kind that the integration may send. False: the kinds of `events`. */
    allEvents: col.bool().default(false),
    events: col.json<string[]>().default([]),
    params: col.json<PostbackParam[]>().default([]),
    active: col.bool().default(true),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    removedAt: col.timestamp().nullable(),
  },
  (t) => [index('partners_postbacks_integration').on(t.integrationId, t.createdAt), check('partners_postbacks_method', sql`method in ('GET', 'POST')`)],
);

/**
 * One fact for one postback or one pixel integration. It is open until `delivered_at` or
 * `dead_at`. `closed_reason` names a delivery that closed before a send, such as `kind withdrawn`.
 * `lease_until` holds a delivery while one worker sends it.
 */
export const deliveries = table(
  'partners',
  'deliveries',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    factId: uuid().notNull(),
    integrationId: uuid().notNull(),
    postbackId: uuid(),
    /** The kind that the delivery sends. */
    event: col.text(),
    attempts: col.integer().default(0),
    lastStatus: col.integer().nullable(),
    lastError: col.text().nullable(),
    nextAttemptAt: col.timestamp(),
    leaseUntil: col.timestamp().nullable(),
    /** The receivers of a Google event that took it, `data_manager` or `ga4`. A retry leaves them out. */
    deliveredTo: col.json<string[]>().default([]),
    /** When a job was last queued for the delivery. Reconcile queues one again after 10 minutes. */
    queuedAt: col.timestamp().nullable(),
    deliveredAt: col.timestamp().nullable(),
    deadAt: col.timestamp().nullable(),
    closedReason: col.text().nullable(),
    /** A test send: never open, never resent. */
    test: col.bool().default(false),
    createdAt: col.createdAt(),
  },
  (t) => [
    uniqueIndex('partners_deliveries_fact_postback').on(t.factId, t.postbackId).where(sql`postback_id is not null`),
    uniqueIndex('partners_deliveries_fact_pixel').on(t.factId, t.integrationId).where(sql`postback_id is null`),
    index('partners_deliveries_due').on(t.nextAttemptAt).where(sql`delivered_at is null and dead_at is null`),
    index('partners_deliveries_partner').on(t.partnerId, t.createdAt),
    // The deliveries that run now: the limit of a partner counts the rows with a lease in the future.
    index('partners_deliveries_leased').on(t.partnerId, t.leaseUntil).where(sql`lease_until is not null`),
    index('partners_deliveries_fact').on(t.factId),
    index('partners_deliveries_integration').on(t.integrationId, t.createdAt),
  ],
);

/**
 * One try of a delivery: the request as sent, without a credential, and the answer. The retention
 * job clears `request`, `response_headers` and `response_body` of old rows and keeps the row.
 */
export const deliveryAttempts = table(
  'partners',
  'delivery_attempts',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    deliveryId: uuid().notNull(),
    n: col.integer(),
    at: col.timestamp(),
    /** `delivered`, `retry`, `paused` or `permanent`. */
    outcome: col.text(),
    status: col.integer().nullable(),
    tookMs: col.integer().nullable(),
    error: col.text().nullable(),
    request: col.json<Record<string, unknown>>().nullable(),
    responseHeaders: col.json<Record<string, string>>().nullable(),
    /** The first 4 KB of the answer. */
    responseBody: col.text().nullable(),
  },
  (t) => [uniqueIndex('partners_delivery_attempts_n').on(t.deliveryId, t.n), index('partners_delivery_attempts_at').on(t.at)],
);

/** The pause of the delivery queue of a partner after a 429. No delivery of the partner goes before `until`. */
export const deliveryPauses = table(
  'partners',
  'delivery_pauses',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    until: col.timestamp(),
    reason: col.text(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex('partners_delivery_pauses_partner').on(t.partnerId)],
);

/** The kinds of row that carry tags. */
export const TAG_KINDS = ['links', 'integrations', 'campaigns'] as const;
export type TagKind = (typeof TAG_KINDS)[number];

/** One tag of a partner. A name is unique per partner whatever its case; the first spelling stays. */
export const tags = table(
  'partners',
  'tags',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    name: col.text(),
    /** The name in lower case: the key that makes a name unique per partner. */
    nameKey: col.text(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex('partners_tags_partner_name').on(t.partnerId, t.nameKey)],
);

/** One tag on one row of a kind. Deleting a tag deletes its rows here. */
export const tagRows = table(
  'partners',
  'tag_rows',
  { id: col.id(), tenantId: col.tenantId(), tagId: uuid().notNull(), kind: col.text(), rowId: uuid().notNull() },
  (t) => [
    uniqueIndex('partners_tag_rows_pair').on(t.tagId, t.kind, t.rowId),
    index('partners_tag_rows_row').on(t.kind, t.rowId),
    check('partners_tag_rows_kind', sql`kind in ('links', 'integrations', 'campaigns')`),
  ],
);

export type IntegrationRow = typeof integrations.$inferSelect;
export type PostbackRow = typeof postbacks.$inferSelect;
export type DeliveryRow = typeof deliveries.$inferSelect;
export type AttemptRow = typeof deliveryAttempts.$inferSelect;
export type TagRow = typeof tags.$inferSelect;

/** The tables of integrations, deliveries and tags. */
export const integrationTables = [integrations, integrationLinks, integrationGoals, postbacks, deliveries, deliveryAttempts, deliveryPauses, tags, tagRows];

/** The access of a partner API key: `read` calls the read routes, `write` every route. */
export const API_KEY_ACCESS = ['read', 'write'] as const;
export type ApiKeyAccess = (typeof API_KEY_ACCESS)[number];

/**
 * The API keys of a partner. A key acts with the live leaves of the person who made it. The table
 * keeps the SHA-256 of a key and its first characters, never the key.
 */
export const partnerApiKeys = table(
  'partners',
  'api_keys',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    /** The person who made the key, the owner or a member. */
    createdBy: uuid().notNull(),
    /** 1 to 60 characters. */
    name: col.text(),
    access: col.text().default('read'),
    /** The first 12 characters of the key, for the list. */
    prefix: col.text(),
    hash: col.text(),
    lastUsedAt: col.timestamp().nullable(),
    revokedAt: col.timestamp().nullable(),
    revokedBy: col.text().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [
    uniqueIndex('partners_api_keys_hash').on(t.hash),
    index('partners_api_keys_partner').on(t.partnerId, t.createdAt),
    check('partners_api_keys_access', sql`access in ('read', 'write')`),
  ],
);

/**
 * The second step of a two-step write of the partner API. A `code` row holds the SHA-256 of a
 * one-time code and what the first step quoted; a `preview` row holds the SHA-256 of a previewed
 * body. A row lives 10 minutes, and a code is spent once.
 */
export const partnerApiConfirmations = table(
  'partners',
  'api_confirmations',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    personId: uuid().notNull(),
    tool: col.text(),
    kind: col.text(),
    hash: col.text(),
    payload: col.json<Record<string, unknown>>().default({}),
    expiresAt: col.timestamp(),
    spentAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [
    index('partners_api_confirmations_lookup').on(t.partnerId, t.personId, t.tool, t.hash),
    index('partners_api_confirmations_expires').on(t.expiresAt),
    check('partners_api_confirmations_kind', sql`kind in ('code', 'preview')`),
  ],
);

export type PartnerApiKeyRow = typeof partnerApiKeys.$inferSelect;

/** The tables of the partner API. */
export const partnerApiTables = [partnerApiKeys, partnerApiConfirmations];

/**
 * One fact that the browser pixel of the app fired for one pixel integration. The app asks for the
 * events of its user, and the insert of this row gives each event once, also on a second replica.
 */
export const appPixels = table(
  'partners',
  'app_pixels',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    integrationId: uuid().notNull(),
    factId: uuid().notNull(),
    userId: uuid().notNull(),
    sentAt: col.createdAt(),
  },
  (t) => [uniqueIndex('partners_app_pixels_fact').on(t.integrationId, t.factId), index('partners_app_pixels_user').on(t.userId, t.sentAt)],
);

export type AppPixelRow = typeof appPixels.$inferSelect;

/** The browser ids that a pixel event matches on: the cookies and the click ids of Meta, TikTok and Google. */
export const BROWSER_ID_NAMES = ['fbp', 'fbc', 'ttp', 'ttclid', 'gclid', 'gbraid', 'wbraid', 'ga_client_id'] as const;
export type BrowserIdName = (typeof BROWSER_ID_NAMES)[number];
export type BrowserIds = Partial<Record<BrowserIdName, string>>;

/**
 * The browser ids of one visitor. `user_id` is the user of the visitor once it signs in. A user
 * with two browsers has two rows, and the newest one wins.
 */
export const browserIds = table(
  'partners',
  'browser_ids',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** The visitor id of `auth`. */
    visitorId: uuid().notNull(),
    userId: uuid(),
    /** Null after an erasure of the user. */
    ids: col.json<BrowserIds>().nullable().personal(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [
    uniqueIndex('partners_browser_ids_visitor').on(t.tenantId, t.visitorId),
    index('partners_browser_ids_user').on(t.userId, t.updatedAt).where(sql`user_id is not null`),
    index('partners_browser_ids_guest').on(t.updatedAt).where(sql`user_id is null`),
  ],
);

export type BrowserIdsRow = typeof browserIds.$inferSelect;

/** Where the spend of a campaign comes from: typed by the partner, or fed by the network of its ads. */
export const CAMPAIGN_SPEND_SOURCES = ['manual', 'imported'] as const;
export type CampaignSpendSource = (typeof CAMPAIGN_SPEND_SOURCES)[number];

/** How a manual campaign spends: one figure spread evenly over its days, or a figure per day. */
export const CAMPAIGN_SPLITS = ['even', 'daily'] as const;
export type CampaignSplit = (typeof CAMPAIGN_SPLITS)[number];

/**
 * One paid campaign of a partner: what it spent, over which UTC days and through which links. Days
 * are `YYYY-MM-DD` text. A null end runs open. Archive is final: an archived campaign changes no
 * more, and its leads stay its own.
 */
export const campaigns = table(
  'partners',
  'campaigns',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    /** 1 to 60 characters. */
    name: col.text(),
    startsOn: col.text(),
    endsOn: col.text().nullable(),
    /** `manual` or `imported`. It never changes. */
    spendSource: col.text().default('manual'),
    /** `even` or `daily`. An imported campaign is `daily`. */
    spendSplit: col.text().default('even'),
    /** The currency that the partner typed the spend in. The spend days convert it to USD. */
    currency: col.currency().default('USD'),
    /**
     * The typed figure in minor units of `currency`, as decimal digits, since 18 decimals of ETH pass
     * a bigint: a budget with an end day, the spend so far without one. `0` for `daily`.
     */
    amountMinor: col.text().default('0'),
    /** The ad network of an imported campaign, such as `meta`. */
    network: col.text().nullable(),
    /** The id of the campaign at its network. */
    externalId: col.text().nullable(),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    archivedAt: col.timestamp().nullable(),
  },
  (t) => [
    index('partners_campaigns_partner').on(t.partnerId, t.startsOn),
    check('partners_campaigns_source', sql`spend_source in ('manual', 'imported')`),
    check('partners_campaigns_split', sql`spend_split in ('even', 'daily')`),
    check('partners_campaigns_days', sql`ends_on is null or ends_on >= starts_on`),
  ],
);

/**
 * The spend of one campaign on one UTC day in USD minor units, with the amount (minor units as
 * decimal digits), the currency, the rate as its source quoted it (`usd_per_unit` or `per_usd`) and
 * the day of that rate. A missing rate day took the nearest earlier day. An absent day spent nothing.
 */
export const campaignSpendDays = table(
  'partners',
  'campaign_spend_days',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    campaignId: uuid().notNull(),
    day: col.text(),
    usdMinor: col.money(),
    currency: col.currency(),
    amountMinor: col.text(),
    rate: col.text(),
    rateQuoted: col.text(),
    rateDay: col.text(),
    /** The network counts of the day, when the source gave them. */
    impressions: col.integer().nullable(),
    clicks: col.integer().nullable(),
  },
  (t) => [uniqueIndex('partners_campaign_spend_days_day').on(t.campaignId, t.day)],
);

/** The links of a campaign. No link sits in two campaigns whose days overlap; the save checks it under the partner lock. */
export const campaignLinks = table(
  'partners',
  'campaign_links',
  { id: col.id(), tenantId: col.tenantId(), campaignId: uuid().notNull(), linkId: col.ref(() => links.id, { onDelete: 'cascade' }) },
  (t) => [uniqueIndex('partners_campaign_links_pair').on(t.campaignId, t.linkId), index('partners_campaign_links_link').on(t.linkId)],
);

/**
 * The ads that an imported campaign launched at its network. A claim reaches an ad by its click id
 * (the network fills its ad id) or, for a network that fills a click id of its own, by the link of
 * the ad: one link per ad.
 */
export const campaignAds = table(
  'partners',
  'campaign_ads',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    campaignId: uuid().notNull(),
    network: col.text(),
    externalAdsetId: col.text(),
    externalAdId: col.text(),
    linkId: uuid(),
    createdAt: col.createdAt(),
  },
  (t) => [
    uniqueIndex('partners_campaign_ads_network_ad').on(t.network, t.externalAdId),
    uniqueIndex('partners_campaign_ads_link').on(t.linkId).where(sql`link_id is not null`),
    index('partners_campaign_ads_campaign').on(t.campaignId),
  ],
);

export type CampaignRow = typeof campaigns.$inferSelect;
export type CampaignSpendDayRow = typeof campaignSpendDays.$inferSelect;

/** The tables of campaigns. */
export const campaignTables = [campaigns, campaignSpendDays, campaignLinks, campaignAds];

/**
 * One domain of partner links. A null partner is ours (`zone`: a zone of ours, a proxied record and
 * a Worker route), shared by every partner of the tenant; a set partner is that partner's own
 * hostname (`cname`: a custom hostname of our zone). A hostname routes to one place, so it is
 * unique across tenants. `refs` holds the ids that the domains driver made, by name.
 */
export const domains = table(
  'partners',
  'domains',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid(),
    /** Lower case, with no trailing dot. */
    hostname: col.text(),
    /** `zone` or `cname`. It never changes. */
    kind: col.text(),
    /** `pending_zone`, `pending_cname`, `pending_cert`, `live` or `failed`. */
    state: col.text(),
    /** `pending`, `active` or `failed`: the provider sees the zone or the CNAME as ours. */
    verification: col.text().default('pending'),
    /** `none`, `pending`, `active` or `failed`. */
    tls: col.text().default('none'),
    nameServers: col.json<string[]>().default([]),
    refs: col.json<Record<string, string>>().default({}),
    /** The last reason of the provider: a refusal, or why the domain still waits. */
    lastError: col.text().nullable(),
    addedBy: col.text(),
    createdAt: col.createdAt(),
    checkedAt: col.timestamp().nullable(),
    /** When the domain first went live. */
    liveAt: col.timestamp().nullable(),
  },
  (t) => [
    uniqueIndex('partners_domains_hostname').on(t.hostname),
    index('partners_domains_partner').on(t.partnerId, t.createdAt),
    index('partners_domains_state').on(t.state, t.createdAt),
    check('partners_domains_kind', sql`kind in ('zone', 'cname')`),
    check('partners_domains_state', sql`state in ('pending_zone', 'pending_cname', 'pending_cert', 'live', 'failed')`),
  ],
);

/** The domain of a link. A link without a row opens on the address of the app. */
export const domainLinks = table(
  'partners',
  'domain_links',
  { id: col.id(), tenantId: col.tenantId(), domainId: uuid().notNull(), linkId: col.ref(() => links.id, { onDelete: 'cascade' }) },
  (t) => [uniqueIndex('partners_domain_links_link').on(t.linkId), index('partners_domain_links_domain').on(t.domainId)],
);

export type DomainRow = typeof domains.$inferSelect;

/** The tables of domains. */
export const domainTables = [domains, domainLinks];

/** The steps of the landing builder, in order. A template names the middle steps that it needs. */
export const BUILDER_STEPS = ['target', 'moments', 'cuts', 'words', 'variants', 'publish'] as const;
export type BuilderStep = (typeof BUILDER_STEPS)[number];
/** The kinds of a builder run: three model tasks and the cuts of the renderer. */
export const BUILDER_RUN_KINDS = ['moments', 'cut', 'words', 'translate'] as const;
export type BuilderRunKind = (typeof BUILDER_RUN_KINDS)[number];
export const BUILDER_RUN_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
export type BuilderRunStatus = (typeof BUILDER_RUN_STATUSES)[number];
/** Why a run failed: the model refused, the provider or the renderer failed, the answer broke its checks, or the worker stopped. */
export const BUILDER_RUN_ERRORS = ['refused', 'provider', 'renderer', 'bad_output', 'worker_lost'] as const;
export type BuilderRunError = (typeof BUILDER_RUN_ERRORS)[number];

/** One place of the asset source that a moments run proposes: `part` is the item part, `at` the second in it. */
export interface BuildMoment {
  id: string;
  part: number;
  at: number;
  /** The beat number that the moment shows, or null for a moment of the rail. */
  beat: number | null;
  reason: string;
}

/** The answer of a moments run: one summary per beat, and the moments. */
export interface BuildProposals {
  beats: Array<{ number: number; summary: string }>;
  moments: BuildMoment[];
}

/** The choice of the partner on the moments step. Every key is the id of a proposed moment. */
export interface BuildSelection {
  kept: string[];
  hero: string | null;
  /** A beat number per kept moment; absent keeps the beat of the model. */
  beats: Record<string, number | null>;
  /** Seconds added to the second of the model, -3 to 3. */
  nudges: Record<string, number>;
}

/** The words of one variant in one language. */
export interface BuildLocaleWords {
  hook: [string, string];
  beats: Array<{ title: string; line: string }>;
}

/** The words of one variant: the hooks that a words run offers, the beats, and each written language. */
export interface BuildFaceWords {
  hooks: Array<[string, string]>;
  locales: Record<string, BuildLocaleWords>;
}

/** One variant of the page: its id, and whether its hero plays the loop or shows the still. */
export interface BuildVariant {
  id: string;
  media: 'clip' | 'still';
}

/** The draft of one generation of a landing in the builder. A published build never changes again. */
export const landingBuilds = table(
  'partners',
  'landing_builds',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    landingId: uuid().notNull(),
    generation: col.integer().default(1),
    /** The content target of the landing: the kind and the key of the item. */
    subject: col.json<{ kind: string; key: string }>(),
    template: col.text(),
    step: col.text().default('target'),
    /** `draft` or `published`. */
    state: col.text().default('draft'),
    proposals: col.json<BuildProposals>().nullable(),
    selection: col.json<BuildSelection>().nullable(),
    /** The words by variant id. */
    words: col.json<Record<string, BuildFaceWords>>().default({}),
    variants: col.json<BuildVariant[]>().default([]),
    /** `private` or `public`, set by the publish. */
    visibility: col.text().nullable(),
    /** The answer of the publish of the landings, so a second publish gives the same answer. */
    published: col.json<Record<string, unknown>>().nullable(),
    publishedAt: col.timestamp().nullable(),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [
    index('partners_landing_builds_partner_created').on(t.partnerId, t.createdAt),
    uniqueIndex('partners_landing_builds_generation').on(t.landingId, t.generation),
    check('partners_landing_builds_step', sql`step in ('target', 'moments', 'cuts', 'words', 'variants', 'publish')`),
    check('partners_landing_builds_state', sql`state in ('draft', 'published')`),
  ],
);

/**
 * One model or cut run of a build, with its tokens and its cost in millionths of a US dollar.
 * `key` is the idempotency key of the start. A done run uses one run of the generation's cap.
 */
export const landingBuildRuns = table(
  'partners',
  'landing_build_runs',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    buildId: uuid().notNull(),
    partnerId: uuid().notNull(),
    kind: col.text(),
    key: col.text(),
    /** The variant that a words or translate run writes. */
    face: col.text().nullable(),
    /** The languages of a translate run, or the extra languages of a cut run. */
    locales: col.json<string[]>().default([]),
    feedback: col.text().nullable(),
    status: col.text().default('queued'),
    error: col.text().nullable(),
    /** The failure in short, at most 500 characters. The operator view shows it, the partner view does not. */
    errorDetail: col.text().nullable(),
    /** The state of each moment of a cut run, by moment id. */
    progress: col.json<Record<string, string>>().default({}),
    reply: col.text().nullable(),
    driver: col.text().nullable(),
    model: col.text().nullable(),
    inputTokens: col.integer().default(0),
    outputTokens: col.integer().default(0),
    cacheReadTokens: col.integer().default(0),
    cacheWriteTokens: col.integer().default(0),
    costMicros: col.money().default(0),
    usesRun: col.bool().default(false),
    startedBy: col.text(),
    createdAt: col.createdAt(),
    startedAt: col.timestamp().nullable(),
    finishedAt: col.timestamp().nullable(),
  },
  (t) => [
    uniqueIndex('partners_landing_build_runs_key').on(t.buildId, t.key),
    uniqueIndex('partners_landing_build_runs_live').on(t.buildId).where(sql`status in ('queued', 'running')`),
    index('partners_landing_build_runs_partner').on(t.partnerId, t.createdAt),
    check('partners_landing_build_runs_kind', sql`kind in ('moments', 'cut', 'words', 'translate')`),
    check('partners_landing_build_runs_status', sql`status in ('queued', 'running', 'done', 'failed')`),
  ],
);

/** A file that a cut run wrote for a build: the still or the loop of one moment, per language. */
export const landingFiles = table(
  'partners',
  'landing_files',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    buildId: uuid().notNull(),
    runId: uuid().notNull(),
    moment: col.text(),
    /** `still` or `loop`. */
    role: col.text(),
    /** Empty for the cut in the language of the item. */
    locale: col.text().default(''),
    /** The storage key. */
    key: col.text(),
    contentType: col.text(),
    bytes: col.integer().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [
    uniqueIndex('partners_landing_files_place').on(t.buildId, t.moment, t.role, t.locale),
    check('partners_landing_files_role', sql`role in ('still', 'loop')`),
  ],
);

export type LandingBuildRow = typeof landingBuilds.$inferSelect;
export type LandingBuildRunRow = typeof landingBuildRuns.$inferSelect;
export type LandingFileRow = typeof landingFiles.$inferSelect;

/** The tables of the landing builder. */
export const builderTables = [landingBuilds, landingBuildRuns, landingFiles];

/**
 * The states of a landing. `draft`: no generation serves yet. `live`: a generation serves the
 * links. `rejected`: a reviewer refused it and no generation serves. `retired`: no link takes it.
 */
export const LANDING_STATES = ['draft', 'live', 'rejected', 'retired'] as const;
export type LandingState = (typeof LANDING_STATES)[number];

/** What an open `partners.landing` request asks: a public landing, or the next generation of one. */
export const LANDING_ASKS = ['public', 'generation'] as const;
export type LandingAsk = (typeof LANDING_ASKS)[number];

/** Where the buttons of a landing page go: the web app, the installed app, or the Mini App. */
export const LANDING_DOORS = ['web', 'pwa', 'telegram'] as const;
export type LandingDoor = (typeof LANDING_DOORS)[number];

/** The steps of the page funnel. A visitor writes each step once per placement. */
export const LANDING_EVENT_KINDS = ['view', 'cta', 'tg', 'install', 'play', 'gate_pass', 'offer_shown', 'offer_claimed', 'goal_prompt_shown', 'goal_prompt_opened'] as const;
export type LandingEventKind = (typeof LANDING_EVENT_KINDS)[number];

/**
 * One landing: a page of one content item, drawn by one template. `page` is the document of the
 * generation in work; `live_page` is the generation that the links serve, so a new generation never
 * reaches a link before it publishes. A null partner is a landing of the product itself.
 */
export const landings = table(
  'partners',
  'landings',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid(),
    /** The content item: a content target kind of the product and its key. */
    subject: col.json<LinkTarget>(),
    /** `<kind>:<key>` of the subject, for the filters. */
    subjectKey: col.text(),
    template: col.text(),
    /** The generation in work. Each build adds one. */
    generation: col.integer().default(1),
    liveGeneration: col.integer().nullable(),
    page: col.json<Record<string, unknown>>().nullable(),
    livePage: col.json<Record<string, unknown>>().nullable(),
    /** `draft`, `live`, `rejected` or `retired`. */
    state: col.text().default('draft'),
    /** Every partner may pick a public landing. */
    public: col.bool().default(false),
    /** The ask of the open `partners.landing` request, and its id. Null: no request is open. */
    askedFor: col.text().nullable(),
    requestId: uuid(),
    /** The reason of the last refusal. */
    reason: col.text().nullable(),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    publishedAt: col.timestamp().nullable(),
  },
  (t) => [
    index('partners_landings_partner').on(t.partnerId, t.createdAt),
    index('partners_landings_subject').on(t.tenantId, t.subjectKey),
    index('partners_landings_public').on(t.tenantId, t.public, t.state),
    check('partners_landings_state', sql`state in ('draft', 'live', 'rejected', 'retired')`),
    check('partners_landings_ask', sql`asked_for is null or asked_for in ('public', 'generation')`),
    check('partners_landings_live', sql`(live_generation is null) = (live_page is null)`),
  ],
);

/**
 * One address of a landing link: its slug, its doors, the delay of its offer and its language. A
 * link opens one placement at most. The offer is the offer of the link.
 */
export const landingPlacements = table(
  'partners',
  'landing_placements',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    linkId: col.ref(() => links.id, { onDelete: 'cascade' }),
    /** 8 lower case letters and digits: the path of the page. */
    slug: col.text(),
    subject: col.json<LinkTarget>(),
    /** `web`, `pwa` or `telegram`. */
    door: col.text().default('web'),
    /** The door of the second button. Null: no second button. */
    secondaryDoor: col.text().nullable(),
    /** `same` or `new`: where the web buttons open. */
    opensIn: col.text().default('same'),
    /** The seconds before the offer sheet rises. */
    offerDelayS: col.integer().default(8),
    /** The hours that a held offer waits for its claim. Null: no deadline. */
    offerHours: col.integer().nullable(),
    /** A locale of the page. Null: the locale of the request. */
    language: col.text().nullable(),
    /** `live` or `paused`. */
    status: col.text().default('live'),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [
    uniqueIndex('partners_landing_placements_slug').on(t.tenantId, t.slug),
    uniqueIndex('partners_landing_placements_link').on(t.linkId),
    index('partners_landing_placements_partner').on(t.partnerId),
    check('partners_landing_placements_door', sql`door in ('web', 'pwa', 'telegram')`),
    check('partners_landing_placements_second', sql`secondary_door is null or (secondary_door in ('web', 'pwa', 'telegram') and secondary_door <> door)`),
    check('partners_landing_placements_opens', sql`opens_in in ('same', 'new')`),
    check('partners_landing_placements_status', sql`status in ('live', 'paused')`),
    check('partners_landing_placements_delay', sql`offer_delay_s between 0 and 600`),
  ],
);

/** The variants that a placement shows and their share of its traffic in percent. The weights add up to 100. */
export const landingPlacementVariants = table(
  'partners',
  'landing_placement_variants',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    placementId: uuid().notNull(),
    landingId: uuid().notNull(),
    /** One lower case letter: a variant of the page document of the landing. */
    variant: col.text(),
    weight: col.integer(),
  },
  (t) => [
    // The generated name of this key is longer than the 63 characters of a Postgres name.
    foreignKey({ name: 'partners_landing_placement_variants_placement', columns: [t.placementId], foreignColumns: [landingPlacements.id] }).onDelete('cascade'),
    uniqueIndex('partners_landing_placement_variants_pair').on(t.placementId, t.landingId, t.variant),
    index('partners_landing_placement_variants_landing').on(t.landingId),
    check('partners_landing_placement_variants_weight', sql`weight between 1 and 100`),
  ],
);

/**
 * The page funnel: one row per placement, visitor and step. `visitor` is the visitor id of `auth`,
 * or `u:<user id>` for a step of a signed-in user. The unique key makes a replayed step write nothing.
 */
export const landingEvents = table(
  'partners',
  'landing_events',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    placementId: uuid().notNull(),
    landingId: uuid().notNull(),
    variant: col.text(),
    linkId: uuid().notNull(),
    visitor: col.text(),
    kind: col.text(),
    clickId: col.text().nullable(),
    language: col.text().nullable(),
    at: col.createdAt(),
  },
  (t) => [
    uniqueIndex('partners_landing_events_step').on(t.placementId, t.visitor, t.kind),
    index('partners_landing_events_placement').on(t.placementId, t.at),
    index('partners_landing_events_link').on(t.linkId, t.at),
  ],
);

/**
 * The offer of a landing that a visitor holds: written at the first hold, with its deadline, and
 * claimed once. One hold per placement and visitor.
 */
export const landingHolds = table(
  'partners',
  'landing_holds',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    placementId: uuid().notNull(),
    landingId: uuid().notNull(),
    variant: col.text(),
    linkId: uuid().notNull(),
    visitorId: col.text(),
    /** The user who claimed it while signed in. */
    userId: uuid(),
    offer: col.json<LinkOffer>(),
    heldAt: col.createdAt(),
    endsAt: col.timestamp().nullable(),
    claimedAt: col.timestamp().nullable(),
  },
  (t) => [uniqueIndex('partners_landing_holds_visitor').on(t.placementId, t.visitorId), index('partners_landing_holds_user').on(t.userId).where(sql`user_id is not null`)],
);

export type LandingRow = typeof landings.$inferSelect;
export type LandingPlacementRow = typeof landingPlacements.$inferSelect;
export type LandingVariantRow = typeof landingPlacementVariants.$inferSelect;
export type LandingEventRow = typeof landingEvents.$inferSelect;
export type LandingHoldRow = typeof landingHolds.$inferSelect;

/** The tables of landings. */
export const landingTables = [landings, landingPlacements, landingPlacementVariants, landingEvents, landingHolds];

/**
 * The states of a partner bot. `requested` waits for review. `approved` has a lease of `telegram`
 * that waits for a Telegram bot, or runs its activation. `active` serves readers. `suspended`
 * keeps its lease while the partner is off or the owner of the bot left the allowed set.
 * `rejected`, `withdrawn` and `deleted` are history.
 */
export const BOT_STATES = ['requested', 'approved', 'active', 'suspended', 'rejected', 'withdrawn', 'deleted'] as const;
export type BotState = (typeof BOT_STATES)[number];

/** The welcome art of a partner bot: a brand art of the product, or an upload in storage. Null: auto. */
export type BotArt = { kind: 'brand'; key: string } | { kind: 'upload'; key: string; media: 'photo' | 'video'; bytes: number };

/**
 * One partner bot: the face that a partner asked for, and the lease of `telegram` (owner kind
 * `partner`, owner id the row id) that ties it to a managed bot once an operator creates or assigns
 * one. Telegram ids are text here. A bot that a new partner leases starts from zero, so every count
 * keys on this row.
 */
export const partnerBots = table(
  'partners',
  'bots',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    state: col.text().default('requested'),
    /** 3 to 64 characters. Telegram shows it as the name of the bot. */
    name: col.text(),
    /** The username that the partner asked for, without the @. */
    suggestedUsername: col.text(),
    /** Null: the welcome of the card provider of the product. */
    welcomeText: col.text().nullable(),
    welcomeButton: col.text().nullable(),
    art: col.json<BotArt>().nullable(),
    /** The note of the partner to the reviewer. */
    note: col.text().nullable(),
    /** The lease of `telegram` since approval. A new lease replaces an ended one. */
    leaseId: uuid(),
    /** The Telegram bot of the lease once it holds one, and its username as Telegram last gave it. */
    telegramBotId: col.text().nullable(),
    username: col.text().nullable(),
    /** The default link: a reader with no bot link of their own gets it. The link step makes it. */
    linkId: uuid(),
    /** Why the bot was rejected or suspended. */
    reason: col.text().nullable(),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    activatedAt: col.timestamp().nullable(),
    deletedAt: col.timestamp().nullable(),
    /** When `getMe` last gave the name and the username. */
    syncedAt: col.timestamp().nullable(),
  },
  (t) => [
    index('partners_bots_partner').on(t.partnerId, t.createdAt),
    uniqueIndex('partners_bots_lease').on(t.leaseId).where(sql`lease_id is not null`),
    uniqueIndex('partners_bots_link').on(t.linkId).where(sql`link_id is not null`),
    index('partners_bots_telegram').on(t.telegramBotId).where(sql`telegram_bot_id is not null`),
    check('partners_bots_state', sql`state in ('requested', 'approved', 'active', 'suspended', 'rejected', 'withdrawn', 'deleted')`),
  ],
);

/** The links of kind `bot`: each opens one partner bot. A bot has its default link and the links that a partner adds. */
export const botLinks = table(
  'partners',
  'bot_links',
  { id: col.id(), tenantId: col.tenantId(), linkId: col.ref(() => links.id, { onDelete: 'cascade' }), botId: uuid().notNull() },
  (t) => [uniqueIndex('partners_bot_links_link').on(t.linkId), index('partners_bot_links_bot').on(t.botId)],
);

/**
 * The readers of a partner bot: one row per bot and Telegram user. The first start payload that
 * names a bot link sets `link_id`; a later one never changes it. `launched_at` is the first Mini
 * App launch, which applies the link once.
 */
export const botReaders = table(
  'partners',
  'bot_readers',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    botId: uuid().notNull(),
    tgUserId: col.text(),
    userId: uuid(),
    linkId: uuid(),
    clickId: col.text().nullable(),
    firstStartedAt: col.timestamp().nullable(),
    lastStartedAt: col.timestamp().nullable(),
    blockedAt: col.timestamp().nullable(),
    launchedAt: col.timestamp().nullable(),
  },
  (t) => [uniqueIndex('partners_bot_readers_reader').on(t.botId, t.tgUserId), index('partners_bot_readers_bot').on(t.botId, t.firstStartedAt)],
);

/** The bot cap of a partner. No row: the default of config. */
export const botTerms = table(
  'partners',
  'bot_terms',
  { id: col.id(), tenantId: col.tenantId(), partnerId: uuid().notNull(), maxBots: col.integer().nullable(), updatedAt: col.updatedAt() },
  (t) => [uniqueIndex('partners_bot_terms_partner').on(t.partnerId)],
);

export type PartnerBotRow = typeof partnerBots.$inferSelect;
export type BotReaderRow = typeof botReaders.$inferSelect;

/** The tables of custom bots. */
export const botTables = [partnerBots, botLinks, botReaders, botTerms];

/** The states of a partner broadcast. `requested` waits for review; `approved` handed the send to `broadcasts`. */
export const PARTNER_BROADCAST_STATES = ['draft', 'requested', 'rejected', 'approved'] as const;
export type PartnerBroadcastState = (typeof PARTNER_BROADCAST_STATES)[number];

/** The art of a partner broadcast: an uploaded picture, or an entry of an art source of the product. */
export type BroadcastArt = { kind: 'upload'; url: string } | { kind: 'source'; source: string; key?: string | undefined };

/**
 * The composer fields of a partner broadcast: the channel, the words, the art, the button, the offer,
 * the audience inside the partner and the send time. `broadcasts` holds the campaign that they make.
 */
export interface BroadcastDraft {
  channel: string;
  /** The fallback locale of the words. */
  locale: string;
  title?: string | undefined;
  body: string;
  /** The words in other locales. */
  translations?: Record<string, { title?: string | undefined; body: string; buttonLabel?: string | undefined }> | undefined;
  art?: BroadcastArt | undefined;
  /** A destination of the product, or an address. */
  button?: { label: string; destination?: string | undefined; url?: string | undefined } | undefined;
  offer?: { kind: string; fields: Record<string, unknown> } | undefined;
  /** The criteria of `broadcasts` that a partner may set. */
  criteria: Record<string, unknown>;
  /** Links of the partner: only the users who came through one of them. */
  links?: string[] | undefined;
  /** One bot of the partner: only its readers, and the send goes through it. */
  bot?: string | undefined;
  /** An ISO time. Absent: at approval. */
  sendAt?: string | undefined;
}

/**
 * One broadcast of a partner: the request layer over one campaign of `broadcasts`. The campaign
 * stays a draft until an operator approves the request; the approval sends it.
 */
export const partnerBroadcasts = table(
  'partners',
  'broadcasts',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    campaignId: uuid().notNull(),
    state: col.text().default('draft'),
    draft: col.json<BroadcastDraft>(),
    /** The open or the last request of the queue of `approvals`. */
    requestId: uuid(),
    /** The audience count when the partner asked. */
    reach: col.integer().nullable(),
    /** Why an operator rejected the request. */
    reason: col.text().nullable(),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    requestedAt: col.timestamp().nullable(),
    decidedAt: col.timestamp().nullable(),
  },
  (t) => [
    index('partners_broadcasts_partner').on(t.partnerId, t.createdAt),
    uniqueIndex('partners_broadcasts_campaign').on(t.campaignId),
    check('partners_broadcasts_state', sql`state in ('draft', 'requested', 'rejected', 'approved')`),
  ],
);

/** A saved composer draft of a partner. `name_key` is the name in lower case: unique per partner. */
export const partnerBroadcastTemplates = table(
  'partners',
  'broadcast_templates',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    partnerId: uuid().notNull(),
    name: col.text(),
    nameKey: col.text(),
    draft: col.json<BroadcastDraft>(),
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex('partners_broadcast_templates_name').on(t.partnerId, t.nameKey)],
);

export type PartnerBroadcastRow = typeof partnerBroadcasts.$inferSelect;
export type PartnerBroadcastTemplateRow = typeof partnerBroadcastTemplates.$inferSelect;

/** The tables of partner broadcasts. */
export const broadcastTables = [partnerBroadcasts, partnerBroadcastTemplates];

export { landingAccess, type LandingAccessRow, landingAccessTables } from './schema/landing-access.mts';
export { LINK_CODES_SQL, LINK_ORPHANS_SQL } from './schema/links-upgrade.mts';

/** Every table of the module. */
export const partnersTables = [
  partners,
  members,
  ...moneyTables,
  ...growthTables,
  ...integrationTables,
  ...partnerApiTables,
  ...campaignTables,
  appPixels,
  browserIds,
  ...botTables,
  ...broadcastTables,
  ...domainTables,
  ...builderTables,
  ...landingTables,
  ...landingAccessTables,
];

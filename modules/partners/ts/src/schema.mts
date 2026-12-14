// The tables of `partners`. Physical names come from the table map. User ids carry no foreign key:
// the fold hooks of an account merge move them.
import { check, col, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { index, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** The states of a partner. `removed` is history: no command changes the row again. */
export const PARTNER_STATUSES = ['active', 'inactive', 'removed'] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

/** How a partner earns: off, a share of the net revenue, or a price per goal. */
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
    broadcastsEnabled: col.bool().default(false),
    paymentsVisible: col.bool().default(false),
    apiEnabled: col.bool().default(false),
    landingBuilder: col.bool().default(false),
    botsEnabled: col.bool().default(false),
    /** The caps. NULL: the default of config. */
    maxLinks: col.integer().nullable(),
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


/** The kinds of a ledger line. A line is never changed or deleted after its insert. */
export const LEDGER_KINDS = ['share', 'refund', 'cpa', 'settlement', 'settlement_return'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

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
    /** `share`, `refund`, `cpa`, `settlement` or `settlement_return`. */
    kind: col.text(),
    amountMinor: col.money(),
    currency: col.currency(),
    /** The payment of a `share` or `refund` line. */
    paymentId: col.text().nullable(),
    /** The goal of a `cpa` line. */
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
    uniqueIndex('partners_ledger_payment_kind').on(t.paymentId, t.kind).where(sql`payment_id is not null`),
    uniqueIndex('partners_ledger_goal_user').on(t.partnerId, t.goalNumber, t.userId).where(sql`kind = 'cpa'`),
    uniqueIndex('partners_ledger_payout_kind').on(t.payoutId, t.kind).where(sql`payout_id is not null`),
    index('partners_ledger_partner_available').on(t.partnerId, t.availableAt),
    index('partners_ledger_partner_earned').on(t.partnerId, t.earnedAt),
    check('partners_ledger_kind', sql`kind in ('share', 'refund', 'cpa', 'settlement', 'settlement_return')`),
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

/** The money tables: terms versions, ledger lines and payouts. */
export const moneyTables = [termsHistory, ledger, payouts];

/** The kinds of a partner link. `landing` and `bot` links come with landings and custom bots. */
export const TRACKING_LINK_KINDS = ['direct', 'landing', 'bot'] as const;
export type TrackingLinkKind = (typeof TRACKING_LINK_KINDS)[number];

/** What a link opens instead of the main page: an item of a content target of the product. */
export interface LinkTarget {
  kind: string;
  key: string;
  position?: number | undefined;
}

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

/** One parameter that a link passes on. `from` reads it under another query name. */
export interface LinkParam {
  name: string;
  from?: string | undefined;
  enabled: boolean;
  required: boolean;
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
    /** A phone that arrives on the web opens the Mini App. Only a link with a target sets it. */
    opensTelegram: col.bool().default(false),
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
  ],
);

/** The condition of a goal: a goal condition of the registry and its parameters. */
export interface GoalConditionValue {
  kind: string;
  params: Record<string, unknown>;
}

/**
 * The numbered goals of a partner. A met goal writes the fact `goal.<number>` and is locked: after
 * the first fact only its name changes. A removed met goal keeps its row with `removed_at`.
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

/** Every table of the module. */
export const partnersTables = [partners, members, ...moneyTables, ...growthTables];

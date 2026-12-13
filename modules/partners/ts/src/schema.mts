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

export const partnersTables = [partners, members];

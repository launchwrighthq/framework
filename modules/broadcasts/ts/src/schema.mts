// The tables of `broadcasts`. The delivery rows of a campaign live in
// `notify_deliveries` with `campaign_id`; these tables hold the campaign, the people that its
// audience gave, and the saved templates.
import { col, table } from '@launchwrighthq/db';
import { index, uniqueIndex } from 'drizzle-orm/pg-core';
import type { AudienceSpec } from './services/audience.mts';
import type { Words } from './services/words.mts';

/** The states of a campaign. */
export const CAMPAIGN_STATES = ['draft', 'scheduled', 'sending', 'paused', 'done', 'cancelled'] as const;
export type CampaignState = (typeof CAMPAIGN_STATES)[number];

/**
 * One campaign. `cursor` is the last user id that the audience gave, so the next page starts after
 * it. `expandedAt` is set when the audience has no next page. `nextAt` is the send time of the
 * first row of the next page, so the channel limits hold across pages.
 */
export const campaigns = table(
  'broadcasts',
  'campaigns',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    name: col.text(),
    /** `draft`, `scheduled`, `sending`, `paused`, `done` or `cancelled`. */
    state: col.text().default('draft'),
    /** The notify channels of the campaign, for example `['telegram', 'in-app']`. */
    channels: col.json<string[]>(),
    /** The criteria of the audience. */
    audience: col.json<AudienceSpec>(),
    /** The words per locale. */
    words: col.json<Words>(),
    /** The `abtests` test of the campaign. NULL: one set of words for everyone. */
    abtest: col.text().nullable(),
    /** The words of each group of `abtest`. A group without an entry gets `words`. */
    groupWords: col.json<Record<string, Words>>().nullable(),
    /** The sender that each row names in `data.sender`, such as one bot of a channel. NULL: the channel default. */
    sender: col.text().nullable(),
    /** The send time of a scheduled campaign. */
    sendAt: col.timestamp().nullable(),
    startedAt: col.timestamp().nullable(),
    pausedAt: col.timestamp().nullable(),
    finishedAt: col.timestamp().nullable(),
    cursor: col.text().nullable(),
    expandedAt: col.timestamp().nullable(),
    nextAt: col.timestamp().nullable(),
    /** The people that the audience gave so far. */
    recipientCount: col.integer().default(0),
    /** The delivery rows written so far. */
    queuedCount: col.integer().default(0),
    lastError: col.text().nullable(),
    createdBy: col.text().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [index().on(t.tenantId, t.state, t.createdAt), index().on(t.state, t.sendAt)],
);

/**
 * One person of a campaign audience: the group of the A/B test and the locale of the words. The
 * unique pair keeps one row per person however often a page runs. `reached` is false for a person
 * with no address on any channel of the campaign.
 */
export const recipients = table(
  'broadcasts',
  'recipients',
  {
    id: col.id(),
    campaignId: col.ref(() => campaigns.id, { onDelete: 'cascade' }),
    tenantId: col.tenantId(),
    userId: col.text(),
    groupName: col.text().nullable(),
    locale: col.locale(),
    reached: col.bool().default(true),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.campaignId, t.userId), index().on(t.userId)],
);

/** A saved message of a tenant. `nameKey` is the name in lower case: unique per tenant. */
export const templates = table(
  'broadcasts',
  'templates',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    name: col.text(),
    nameKey: col.text(),
    channels: col.json<string[]>(),
    words: col.json<Words>(),
    createdBy: col.text().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.nameKey)],
);

export type CampaignRow = typeof campaigns.$inferSelect;
export type TemplateRow = typeof templates.$inferSelect;

export const broadcastsTables = [campaigns, recipients, templates];

// The tables of `audience`. Physical names come from the table map.
import { col, table } from '@launchwrighthq/db';
import { users } from '@launchwrighthq/auth/schema';
import { bigint, date, doublePrecision, index, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/**
 * Where one user came from: the raw facts of the first door and the source and channel that the
 * ordered rules gave. One row per user, written once (`insert ... on conflict do nothing`).
 * `created_at` is the creation time of the user, so a backfilled row counts on its sign-up day.
 */
export const audienceAcquisitions = table(
  'audience',
  'acquisitions',
  {
    tenantId: col.tenantId(),
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `invite`, `paid`, `email`, `social`, `search`, `websites`, `telegram-link`, `direct` or a product source. */
    source: col.text(),
    /** The engine, the network, the site, `invite`, `telegram`, `direct` or a product channel. */
    channel: col.text(),
    /** The rule that decided: a product rule name, a framework rule name, `no-visitor` or `backfill`. */
    rule: col.text(),
    /** The surface of the first door, for example `browser`, `pwa` or `miniapp`. */
    surface: text(),
    utmSource: text(),
    utmMedium: text(),
    utmCampaign: text(),
    clickIdName: text(),
    referrerHost: text(),
    landing: text(),
    /** The network of an in-app browser that the user agent names. */
    inApp: text(),
    startParam: text(),
    createdAt: col.createdAt(),
  },
  (t) => [index().on(t.tenantId, t.createdAt), index().on(t.tenantId, t.source, t.channel)],
);

const seoCounts = () => ({
  clicks: bigint({ mode: 'number' }).notNull().default(0),
  impressions: bigint({ mode: 'number' }).notNull().default(0),
  /** The sum of position times impressions. The mean position is `position_sum / impressions`. */
  positionSum: doublePrecision().notNull().default(0),
});

/** Search console rows per tenant, engine, day and query. The import upserts on the unique key. */
export const audienceSeoQueries = table(
  'audience',
  'seo_queries',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** `google`, `bing`, `yandex` or a project driver name. */
    engine: col.text(),
    day: date({ mode: 'string' }).notNull(),
    query: col.text(),
    ...seoCounts(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.engine, t.day, t.query), index().on(t.tenantId, t.day)],
);

/** Search console rows per tenant, engine, day and page address. The import upserts on the unique key. */
export const audienceSeoPages = table(
  'audience',
  'seo_pages',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    engine: col.text(),
    day: date({ mode: 'string' }).notNull(),
    url: col.text(),
    ...seoCounts(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.engine, t.day, t.url), index().on(t.tenantId, t.day)],
);

/** Every table of the module, for `createTables` and the schema merge. */
export const audienceTables = [audienceAcquisitions, audienceSeoQueries, audienceSeoPages];

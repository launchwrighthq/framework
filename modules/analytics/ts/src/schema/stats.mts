// The tables of the rollup engine. Physical names come from the table map.
import { col, table } from '@launchwrighthq/db';
import { bigint, boolean, integer, jsonb, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

const dim = () => text().notNull().default('');

/** The count of one measure of a source per tenant, UTC hour and up to four dims. The job writes it. */
export const analyticsStatBuckets = table(
  'analytics',
  'stat_buckets',
  {
    tenantId: col.tenantId(),
    /** `<source>.<measure>`. */
    metric: col.text(),
    /** The start of the hour, in UTC. */
    hour: col.timestamp(),
    d1: dim(),
    d2: dim(),
    d3: dim(),
    d4: dim(),
    value: bigint({ mode: 'number' }).notNull(),
    updatedAt: col.updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.metric, t.hour, t.d1, t.d2, t.d3, t.d4] })],
);

/** An hour older than the trailing window that a late write changed. Each run counts it again until `until`. */
export const analyticsDirtyHours = table(
  'analytics',
  'dirty_hours',
  {
    source: col.text(),
    hour: col.timestamp(),
    until: col.timestamp(),
    /** The time of the last mark. Each new mark moves it forward. */
    markedAt: col.timestamp(),
    /** The `marked_at` that the last count read. A mark with another `marked_at` is fresh. */
    countedMark: timestamp({ withTimezone: true, mode: 'date' }),
  },
  (t) => [primaryKey({ columns: [t.source, t.hour] })],
);

/** What the job last did for one source: the hours its buckets cover and the version they hold. */
export const analyticsRollupState = table('analytics', 'rollup_state', {
  source: text().primaryKey(),
  version: integer().notNull(),
  /** The buckets are complete for `[covered_from, covered_to)`. A read counts the rest live. */
  coveredFrom: col.timestamp(),
  coveredTo: col.timestamp(),
  /** True once the backfill reached the first event of the source. */
  complete: boolean().notNull().default(false),
  lastRunAt: col.timestamp(),
  lastRows: integer().notNull().default(0),
  lastMs: integer().notNull().default(0),
});

/** A stored answer that no bucket can hold, such as a state now or a top list, per key and range. */
export const analyticsSnapshots = table(
  'analytics',
  'snapshots',
  {
    key: col.text(),
    range: col.text(),
    computedAt: col.timestamp(),
    value: jsonb().$type<unknown>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.range] })],
);

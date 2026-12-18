// The tables of the stats module. Physical names come from the table map.
import { col, table } from '@launchwrighthq/db';
import { bigint, bigserial, boolean, index, integer, jsonb, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

const dim = () => text().notNull().default('');
const value = () => bigint({ mode: 'number' }).notNull();

/** The sum of one measure per tenant, UTC hour and four dims. Metric `<source>.<measure>`. */
export const statsBuckets = table(
  'stats',
  'buckets',
  {
    tenantId: col.tenantId(),
    metric: col.text(),
    hour: col.timestamp(),
    d1: dim(),
    d2: dim(),
    d3: dim(),
    d4: dim(),
    value: value(),
    updatedAt: col.updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.metric, t.hour, t.d1, t.d2, t.d3, t.d4] }), index('stats_buckets_hour_idx').on(t.hour)],
);

/** The hourly buckets of one UTC day, summed. `day` is the UTC midnight. */
export const statsDays = table(
  'stats',
  'days',
  {
    tenantId: col.tenantId(),
    metric: col.text(),
    day: col.timestamp(),
    d1: dim(),
    d2: dim(),
    d3: dim(),
    d4: dim(),
    value: value(),
    updatedAt: col.updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.metric, t.day, t.d1, t.d2, t.d3, t.d4] }), index('stats_days_day_idx').on(t.day)],
);

/** An append-only log of hours that a late write changed. A run reads the rows, then deletes the ones it read. */
export const statsMarks = table(
  'stats',
  'marks',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    source: col.text(),
    hour: col.timestamp(),
    /** Each run counts the hour again until this moment has passed. */
    until: col.timestamp(),
    markedAt: timestamp({ withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [index('stats_marks_source_idx').on(t.source, t.id)],
);

/** What the last run did for one source, and the span its stored rows cover. */
export const statsState = table('stats', 'state', {
  source: text().primaryKey(),
  kind: col.text(),
  version: col.text(),
  fingerprint: text(),
  coveredFrom: col.timestamp(),
  coveredTo: col.timestamp(),
  complete: boolean().notNull().default(false),
  /** Where the next `touched` query starts: the start of the oldest open transaction at the last run. */
  touchedFrom: col.timestamp(),
  lastRunAt: col.timestamp(),
  lastRows: integer().notNull().default(0),
  lastMs: integer().notNull().default(0),
  /** Dims past `stats.maxDimValues`: `{ dim, hour, values }`. */
  warnings: jsonb().$type<Array<{ dim: string; hour: string; values: number }>>().notNull().default([]),
});

/** One person fact per tenant, UTC day, subject and two dims. `at` is the first moment of that day. Fact `<source>.<fact>`. */
export const statsPersonDays = table(
  'stats',
  'person_days',
  {
    tenantId: col.tenantId(),
    fact: col.text(),
    day: col.timestamp(),
    subject: col.text(),
    d1: dim(),
    d2: dim(),
    at: col.timestamp(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.fact, t.day, t.subject, t.d1, t.d2] }), index('stats_person_days_subject_idx').on(t.subject)],
);

/** A stored answer that no bucket can hold, such as a state now or a top list, per key and range. */
export const statsSnapshots = table(
  'stats',
  'snapshots',
  {
    key: col.text(),
    range: col.text(),
    computedAt: col.timestamp(),
    value: jsonb().$type<unknown>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.range] })],
);

/** Every table of the module, for `createTables` and the schema merge. */
export const statsTables = [statsBuckets, statsDays, statsMarks, statsState, statsPersonDays, statsSnapshots];

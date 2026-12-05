// The tracked events and their rollups. Physical names come from the table map.
import { col, table, uuidv7 } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { bigint, index, primaryKey, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

/**
 * One row per tracked event. The primary key is `(id, at)` and no other constraint is unique, so
 * a project can turn the table into a range partition on `at` with a hand-written migration.
 */
export const analyticsEvents = table(
  'analytics',
  'events',
  {
    id: uuid().notNull().default(sql`gen_random_uuid()`).$defaultFn(uuidv7),
    tenantId: col.tenantId(),
    /** A dotted name, for example `checkout.completed`. */
    name: col.text(),
    /** The user or visitor id of the actor. */
    actorId: col.text(),
    props: col.json<Record<string, unknown>>(),
    at: timestamp({ withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.id, t.at] }), index().on(t.tenantId, t.name, t.at), index().on(t.tenantId, t.actorId, t.at)],
);

/**
 * Event counts per tenant, name, bucket and dims. `rollup()` writes them with an upsert on the
 * unique key, so a second run over the same range gives the same rows.
 */
export const analyticsRollups = table(
  'analytics',
  'rollups',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    name: col.text(),
    /** `hour` or `day`. */
    bucket: col.text(),
    /** The UTC start of the hour or the day. */
    bucketStart: col.timestamp(),
    /** The md5 of `dims` as jsonb text. `{}` for an event without dims. */
    dimsHash: col.text(),
    /** The values of the dims of the event definition, for example `{ "plan": "pro" }`. */
    dims: col.json<Record<string, unknown>>(),
    count: bigint({ mode: 'number' }).notNull(),
    updatedAt: col.updatedAt(),
  },
  (t) => [unique().on(t.tenantId, t.name, t.bucket, t.bucketStart, t.dimsHash), index().on(t.tenantId, t.name, t.bucket, t.bucketStart)],
);

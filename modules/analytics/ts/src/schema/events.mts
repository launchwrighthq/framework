// The tracked events. Physical names come from the table map.
import { col, table, uuidv7 } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { index, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';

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

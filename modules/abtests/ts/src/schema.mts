// The table of `abtests`. Physical names come from the table map.
import { col, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { index, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/**
 * Exposures and actions. An exposure row holds the group the person saw. An action row takes the
 * group of its exposure. Exactly one of `user_id` and `visitor_id` is set (the service writes the
 * rows; the merged schema carries no check constraint): a sign-in moves the rows of a visitor to
 * the user.
 */
export const abtestsEvents = table(
  'abtests',
  'events',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** The id the client gave the exposure. An action names the exposure it belongs to. */
    exposureId: uuid().notNull(),
    /** `exposed` or `action`. */
    kind: col.text(),
    /** The action name. Null on an exposure. */
    action: text(),
    userId: uuid(),
    visitorId: uuid(),
    test: col.text(),
    /** The group of the test. */
    groupName: col.text(),
    /** A product reference, for example the item that the exposure showed. The product moves it. */
    subjectRef: text(),
    surface: col.text(),
    at: col.createdAt(),
  },
  (t) => [
    uniqueIndex('abtests_events_exposure_unique').on(t.exposureId).where(sql`kind = 'exposed'`),
    uniqueIndex('abtests_events_action_unique').on(t.exposureId, t.action).where(sql`kind = 'action'`),
    index().on(t.tenantId, t.test, t.at),
    index().on(t.userId, t.at),
    index().on(t.visitorId).where(sql`visitor_id is not null`),
  ],
);

/** Every table of the module, for `createTables` and the schema merge. */
export const abtestsTables = [abtestsEvents];

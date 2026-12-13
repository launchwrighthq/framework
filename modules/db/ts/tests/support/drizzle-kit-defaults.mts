import { boolean, integer, smallint, unique, uuid } from 'drizzle-orm/pg-core';
import { table } from '../../src/index.mts';

/** The table of KIT_DEFAULTS_HISTORY as a Launchwright table, with no change. A schema source of `lw db diff`. */
export const kitCounters = table(
  'app',
  'counters',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    profileId: uuid('profile_id'),
    tier: smallint('tier').notNull().default(1),
    attempts: integer('attempts').notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => [unique('counters_owner').on(t.ownerId, t.profileId).nullsNotDistinct()],
);

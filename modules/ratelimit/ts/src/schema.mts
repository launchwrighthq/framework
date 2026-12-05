// The table of the `database` rate store. Python reads the same table.
import { col, table } from '@launchwrighthq/db';
import { bigint, date, doublePrecision, index, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * `ratelimit_buckets`: one row per bucket. `count`, `prev` and `start` hold the state of
 * `services/algorithm.mts`. `allowed` is the answer of the last take. The sweeper deletes the rows
 * whose `expires_at` has passed.
 */
export const buckets = table(
  'ratelimit',
  'buckets',
  {
    key: col.text().primaryKey(),
    count: doublePrecision().notNull(),
    prev: doublePrecision().notNull().default(0),
    start: bigint({ mode: 'number' }).notNull(),
    allowed: col.bool(),
    expiresAt: col.timestamp(),
  },
  (t) => [index().on(t.expiresAt)],
);

/**
 * `ratelimit_quota_windows`: one row per quota, subject and local day (`day`). `ends_at` is the
 * next local midnight. `held` counts open holds and `used` counts committed ones.
 */
export const quotaWindows = table(
  'ratelimit',
  'quota_windows',
  {
    policy: col.text(),
    subject: col.text(),
    day: date({ mode: 'string' }).notNull(),
    endsAt: col.timestamp(),
    used: col.integer().default(0),
    held: col.integer().default(0),
    updatedAt: col.updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.policy, t.subject, t.day] }), index().on(t.endsAt)],
);

/**
 * `ratelimit_reservations`: one row per window of a reservation `id`. `state` is `held`,
 * `committed`, `released` or `expired`. `owner` is the effect id when an effect owns the hold.
 */
export const quotaReservations = table(
  'ratelimit',
  'reservations',
  {
    id: uuid().notNull(),
    policy: col.text(),
    subject: col.text(),
    day: date({ mode: 'string' }).notNull(),
    cost: col.integer(),
    owner: col.text(),
    state: col.text().default('held'),
    createdAt: col.createdAt(),
    expiresAt: col.timestamp(),
    settledAt: timestamp({ withTimezone: true, mode: 'date' }),
  },
  (t) => [primaryKey({ columns: [t.id, t.policy, t.subject, t.day] }), index().on(t.state, t.expiresAt)],
);

/** Every table of the module, for `lw db schema` and the tests. */
export const ratelimitTables = [buckets, quotaWindows, quotaReservations];

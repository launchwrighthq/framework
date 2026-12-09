import { sql } from 'drizzle-orm';
import { bigint, index, integer } from 'drizzle-orm/pg-core';
import { check, col, table } from '../../src/index.mts';

/** The table of KIT_IDENTITY_HISTORY as a Launchwright table, with no change. A schema source of `lw db diff`. */
export const kitEvents = table(
  'app',
  'events',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    position: bigint({ mode: 'number' }).generatedByDefaultAsIdentity(),
    kind: col.text(),
    amount: col.integer(),
    deletedAt: col.timestamp().nullable(),
  },
  (t) => [index('events_kind_live').on(t.kind).where(sql`${t.deletedAt} is null`), check('events_amount_positive', sql`${t.amount} > 0`)],
);

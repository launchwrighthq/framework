// The tables of the ops module. `lw db schema` reads them from `@launchwrighthq/ops/schema`.
import { table } from '@launchwrighthq/db';
import { integer, text, timestamp } from 'drizzle-orm/pg-core';

export {
  type ChatState,
  type EventRouting,
  type SupplierState,
  statusChats,
  statusEvents,
  statusMessages,
  statusMutes,
  statusTables,
  statusTargets,
} from './status/schema.mts';

/**
 * The repeat state of the alert relay, one row per alert key: the severity and the time of the
 * last delivery, and the raises held back since then. Every replica reads and writes the same
 * row, so a restart or a second replica does not deliver the alert again. A row with a null
 * `deliveredAt` holds no delivery. Table key `ops.alert_log`, default name `ops_alert_log`.
 */
export const alertLog = table('ops', 'alert_log', {
  key: text().primaryKey(),
  severity: text(),
  deliveredAt: timestamp({ withTimezone: true, mode: 'date' }),
  held: integer().notNull().default(0),
});

/** Every table of the core ops module. */
export const opsTables = [alertLog];

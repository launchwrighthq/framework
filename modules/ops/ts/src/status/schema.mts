// The table of the status app. `lw db schema` reads it from `@launchwrighthq/ops/schema`.
import { col, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { bigint, jsonb, text } from 'drizzle-orm/pg-core';

/** The state of one supplier at the last run: the probe result and the balance against its threshold. */
export interface SupplierState {
  ok: boolean;
  low: boolean;
}

/**
 * One row per Telegram chat: the id of the status message that each run edits, the supplier
 * states of the last run, and the time of each alert sent (epoch ms per alert key) for the dedupe
 * window. Table key `ops.status_message`, default name `ops_status_message`.
 */
export const statusMessages = table('ops', 'status_message', {
  chatId: text().primaryKey(),
  messageId: bigint({ mode: 'number' }),
  states: jsonb().$type<Record<string, SupplierState>>().notNull().default(sql`'{}'::jsonb`),
  alerts: jsonb().$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
  updatedAt: col.updatedAt(),
});

/** Every table of the status app. */
export const statusTables = [statusMessages];

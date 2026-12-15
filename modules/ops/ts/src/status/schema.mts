// The tables of the status app. `lw db schema` reads them from `@launchwrighthq/ops/schema`.
import { col, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, jsonb, smallint, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const tz = () => timestamp({ withTimezone: true, mode: 'date' });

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

/** What the router did with one event. Chat ids are strings. */
export interface EventRouting {
  dropped: boolean;
  muted: boolean;
  /** The dedupe window held the event back. */
  held: boolean;
  /** The chats that the event goes to. */
  chats: string[];
  /** The chats whose quiet hours held the event back. */
  quiet: string[];
  /** The chats where the event went out in a fold message. */
  folded: string[];
  /** A resolved event: the id of the firing row whose messages it answers. */
  resolves?: string;
  /**
   * A resolved event: the firing rows that it closed while their send still ran. The sender of
   * each one sends the resolved reply and the edit once it stores its message ids.
   */
  inFlight?: string[];
}

/**
 * One event of the status app: its fields, its routing and the Telegram message id per chat.
 * A mail event keeps its `Message-ID`, which is unique, so a second post of one mail stores
 * nothing. Table key `ops.status_event`, default name `ops_status_event`.
 */
export const statusEvents = table(
  'ops',
  'status_event',
  {
    id: col.id(),
    source: text().notNull(),
    key: text().notNull(),
    severity: text().notNull(),
    state: text().notNull(),
    title: text().notNull(),
    body: text(),
    labels: jsonb().$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    link: text(),
    mailMessageId: text(),
    createdAt: col.createdAt(),
    routing: jsonb().$type<EventRouting>().notNull().default(sql`'{}'::jsonb`),
    /** Chat id to Telegram message id. */
    messages: jsonb().$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
    resolvedAt: tz(),
  },
  (t) => [uniqueIndex().on(t.mailMessageId), index().on(t.key, t.createdAt), index().on(t.createdAt)],
);

export const CHAT_STATES = ['on', 'off', 'removed'] as const;
export type ChatState = (typeof CHAT_STATES)[number];

/**
 * One chat that the bot is in: its state, the lowest severity it gets, the sources it gets
 * (`"all"` or a list) and its quiet hours (whole hours in `opsStatus.timezone`). The home chat
 * has `home` true. Table key `ops.status_chat`, default name `ops_status_chat`.
 */
export const statusChats = table('ops', 'status_chat', {
  chatId: text().primaryKey(),
  title: text(),
  state: text().$type<ChatState>().notNull().default('off'),
  level: text().notNull().default('warning'),
  sources: jsonb().$type<'all' | string[]>().notNull().default(sql`'"all"'::jsonb`),
  quietFrom: smallint(),
  quietTo: smallint(),
  home: boolean().notNull().default(false),
  updatedAt: col.updatedAt(),
});

/** One mute: a key glob, its end, and the Telegram user id of the owner who set it. Table key `ops.status_mute`. */
export const statusMutes = table('ops', 'status_mute', {
  pattern: text().primaryKey(),
  until: tz().notNull(),
  setBy: bigint({ mode: 'number' }).notNull(),
  createdAt: col.createdAt(),
});

/**
 * One uptime target: its state (`up`, `down`, `unknown`), the failed and passed checks in a row,
 * the failed Worker checks in a row, the last change, the last Worker batch and the last own
 * check. Table key `ops.status_target`, default name `ops_status_target`.
 */
export const statusTargets = table('ops', 'status_target', {
  name: text().primaryKey(),
  url: text().notNull(),
  state: text().$type<'up' | 'down' | 'unknown'>().notNull().default('unknown'),
  failCount: integer().notNull().default(0),
  passCount: integer().notNull().default(0),
  edgeFailCount: integer().notNull().default(0),
  changedAt: tz(),
  lastBatchAt: tz(),
  lastCheckAt: tz(),
});

/** Every table of the status app. */
export const statusTables = [statusMessages, statusEvents, statusChats, statusMutes, statusTargets];

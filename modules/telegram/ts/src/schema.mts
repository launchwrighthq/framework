// The tables of `telegram`. Telegram ids fit in 52 bits, so they are `bigint`
// columns read as numbers. A project renames a table through the table map, for example
// `db.tables.telegram.bots`.
import { col, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { bigint, index, text, uniqueIndex } from 'drizzle-orm/pg-core';

/** A Telegram id (user, chat or bot) as a number. Telegram keeps them under 2^52. */
const tgId = () => bigint({ mode: 'number' });

/**
 * One bot that the database holds: a bot added by hand (`kind` `db`) or a bot that a manager bot
 * adopted (`kind` `managed`). Bots from config are not rows. `token_sealed` holds the token,
 * sealed with the `secrets` sealed box, when the `sealed` token vault keeps it.
 */
export const bots = table(
  'telegram',
  'bots',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    botId: tgId().notNull(),
    /** A short name for config, commands and features, for example `brand`. Unique per tenant. */
    name: col.text(),
    username: col.text().nullable(),
    /** `db` or `managed`. */
    kind: col.text().default('db'),
    /** `webhook` or `polling`. */
    transport: col.text().default('webhook'),
    /** For a managed bot: the manager bot and the account that owns the bot. */
    managerBotId: tgId(),
    ownerUserId: tgId(),
    /** The `first_name` that Telegram reports: the name a reader sees. */
    firstName: col.text().nullable(),
    /** When `getMe` last answered for a managed bot (the sync job). */
    syncedAt: col.timestamp().nullable(),
    tokenSealed: col.text().nullable(),
    tokenRotatedAt: col.timestamp().nullable(),
    active: col.bool().default(true),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.botId), uniqueIndex().on(t.tenantId, t.name), index().on(t.managerBotId)],
);

/**
 * Session values of the `db` session driver: one JSON value per key, with an expiry. The engine
 * keys sessions by bot, chat, user and kind, and callback refs by bot and hash.
 */
export const sessions = table('telegram', 'sessions', {
  key: text().primaryKey(),
  value: col.json<unknown>(),
  expiresAt: col.timestamp(),
  updatedAt: col.updatedAt(),
});

/**
 * State values of the `db` state driver: one JSON value per key, with an optional expiry and an
 * optional use count. A read ignores an expired row; `prune()` deletes the expired rows.
 */
export const telegramState = table('telegram', 'state', {
  key: text().primaryKey(),
  value: col.json<unknown>(),
  expiresAt: col.timestamp().nullable(),
  uses: col.integer().nullable(),
  createdAt: col.createdAt(),
});

/** The blocked set: chats that answered a send to this bot with 403. */
export const blocked = table(
  'telegram',
  'blocked',
  {
    id: col.id(),
    botId: tgId().notNull(),
    chatId: tgId().notNull(),
    reason: col.text().default('blocked'),
    blockedAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.botId, t.chatId)],
);

/**
 * The users of each bot: one row per bot and Telegram user who wrote to the bot in a private chat.
 * The runtime writes a row when config `telegram.users.track` is true. `tenantId` is the tenant of
 * the bot. `userId` is the app user id, which `TELEGRAM_USERS.link` sets. The notify recipient
 * resolver reads this table.
 */
export const botUsers = table(
  'telegram',
  'users',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    botId: tgId().notNull(),
    /** The Telegram user id. */
    tgUserId: tgId().notNull(),
    /** The private chat with the bot. For a user, it is the same number as the user id. */
    chatId: tgId().notNull(),
    /** The app user id (for example the `auth` user id), when the project linked one. */
    userId: col.text().nullable(),
    /** The locale of the user: the chosen locale, else `language_code`. */
    locale: col.text().nullable(),
    /** The Telegram username without the @, so `/grant @name` finds the user. */
    username: col.text().nullable().personal(),
    /** The payload of the first `/start` link that the user opened. */
    startPayload: col.text().nullable().personal(),
    /** Whether the user had Telegram Premium at the last update. Null: unknown. */
    isPremium: col.bool().nullable(),
    /** When the user last sent an update from the private chat, to about a minute. */
    lastSeenAt: col.timestamp().nullable(),
    /** When the bot learned that it may write to the user. Null: unknown. */
    writeAccessAt: col.timestamp().nullable(),
    /** How it learned it: `message`, `write_access_allowed`, `miniapp`, `member` or `probe`. */
    writeAccessSource: col.text().nullable(),
    /** When the user blocked the bot (a 403, a `my_chat_member` kicked, the reach probe). Null: not blocked. */
    blockedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.botId, t.tgUserId), index().on(t.tenantId, t.botId), index().on(t.tenantId, t.userId)],
);

/**
 * The roles that `/grant` gives (the `db` role provider). One row per tenant, Telegram user and
 * role. A role holds on every bot of the tenant.
 */
export const roles = table(
  'telegram',
  'roles',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    tgUserId: tgId().notNull(),
    role: col.text(),
    /** The Telegram user who granted it. Null for a grant from code. */
    grantedBy: tgId(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.tgUserId, t.role), index().on(t.tenantId, t.role)],
);

/**
 * The group chats and channels that a bot is in, from `my_chat_member`. `status` is the bot's
 * member status (`member`, `administrator`, `left`, `kicked`). A chat can be bound to a subject (a
 * tenant, an org or a user), so a notice for the subject goes to the chat.
 */
export const chats = table(
  'telegram',
  'chats',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    botId: tgId().notNull(),
    chatId: tgId().notNull(),
    /** `group`, `supergroup` or `channel`. */
    type: col.text(),
    title: col.text().nullable(),
    status: col.text(),
    /** The binding: `tenant`, `org` or `user`, and its id. */
    subjectType: col.text().nullable(),
    subjectId: col.text().nullable(),
    boundAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.botId, t.chatId), index().on(t.tenantId, t.subjectType, t.subjectId)],
);

/**
 * One-time deep link tokens: `https://t.me/<bot>?start=<token>` links the Telegram user who opens
 * it to the app user. Only the SHA-256 of the token is stored. A user holds one token at a time.
 */
export const links = table(
  'telegram',
  'links',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    botId: tgId().notNull(),
    /** The app user id that the link gives. */
    userId: col.text(),
    tokenSha256: col.text(),
    expiresAt: col.timestamp(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.tokenSha256), index().on(t.botId, t.userId)],
);

/** The activation steps of a lease, in the order they run. */
export const LEASE_STEPS = ['token', 'webhook', 'profile', 'commands', 'menu', 'link', 'activate'] as const;
export type LeaseStep = (typeof LEASE_STEPS)[number];

/**
 * What activation did: the steps done, and the step that failed last with its message. `photo` is
 * why the last profile write set no profile photo, or null after a photo that Telegram took. A
 * photo error never fails the profile step.
 */
export interface LeaseSteps {
  done: LeaseStep[];
  failed: { step: LeaseStep; message: string } | null;
  photo?: { message: string } | null;
}

/**
 * A lease ties one managed bot to an owner of another module, by `owner_kind` and `owner_id`.
 * `waiting`: no bot yet. `creating`: an operator opened the creation link in Telegram. `attached`:
 * a bot is held and activation is not done (or the owner of the bot left the allowed set).
 * `active`: the bot serves the owner. `ended`: the bot is free again. Every step write moves
 * `version`, so a write that read an older version changes nothing.
 */
export const leases = table(
  'telegram',
  'leases',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    ownerKind: col.text(),
    ownerId: col.text(),
    /** The bot name that the profile step sets. */
    name: col.text(),
    suggestedUsername: col.text().nullable(),
    botId: tgId(),
    state: col.text().default('waiting'),
    /** The Telegram account that opened the creation link. */
    creatingBy: tgId(),
    creatingAt: col.timestamp().nullable(),
    steps: col.json<LeaseSteps>().nullable(),
    version: col.integer().default(0),
    /** What the `link` step of the owner made, for example a link id. */
    linkRef: col.text().nullable(),
    activatedAt: col.timestamp().nullable(),
    endedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [
    uniqueIndex('telegram_leases_live_bot').on(t.botId).where(sql`state in ('attached', 'active')`),
    index().on(t.tenantId, t.ownerKind, t.ownerId),
    index().on(t.tenantId, t.state),
  ],
);

/** The tables of the module, in creation order. */
export const telegramTables = [bots, sessions, telegramState, blocked, botUsers, roles, chats, links, leases];

export type BotRow = typeof bots.$inferSelect;
export type BotUserRow = typeof botUsers.$inferSelect;
export type RoleRow = typeof roles.$inferSelect;
export type ChatRow = typeof chats.$inferSelect;
export type LeaseRow = typeof leases.$inferSelect;

// The tables of `notify`. The physical names are `notify_<key>` unless
// the table map renames them.
//
// `tenant_id` is a plain nullable uuid in most of these tables: a notification without a tenant (a
// system notification) has NULL. So these tables do not use `col.tenantId()` (NOT NULL), and each
// query filters on the user id.
//
// `preferences` is the exception. A user has one set of preferences per tenant, and a tenant operator
// changes only the set of the own tenant. So its `tenant_id` is `col.tenantId()`, and the rows of a
// system notification use `DEFAULT_TENANT_ID` (the tenant of a single-tenant project).
import { col, table, tableName } from '@launchwrighthq/db';
import { index, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/** A delivery mode: no send, a send at once, or one digest per hour or per day. */
export type DeliveryMode = 'off' | 'instant' | 'hourly' | 'daily';
/**
 * The states of a delivery row. `pending` changes to one of the others, once. `skipped`: the renderer
 * gave null at send time, so nothing went out.
 */
export type DeliveryState = 'pending' | 'sent' | 'failed' | 'skipped';
/**
 * Where a delivery came from. `auto`: an automatic type, which obeys the send window and the cap.
 * `instant`: a type that a user action or a fact sends at once. `broadcast`: a campaign row.
 */
export type SourceKind = 'auto' | 'instant' | 'broadcast';

/**
 * One row per tenant, user, type and channel that differs from the definition default. Type `*` is
 * the switch of every type of a channel, and channel `*` the switch of every channel of a type.
 */
export const preferences = table(
  'notify',
  'preferences',
  {
    id: col.id(),
    /** The tenant of the row. `DEFAULT_TENANT_ID` for the notifications without a tenant. */
    tenantId: col.tenantId(),
    userId: col.text(),
    type: col.text(),
    channel: col.text(),
    /** `off`, `instant`, `hourly` or `daily`. */
    mode: col.text(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.userId, t.type, t.channel)],
);

/**
 * The quiet window of a user: from `start` to `end` local time in `timezone`, both `HH:MM`. A start
 * after the end spans midnight (`22:00` to `07:00`). A send inside the window waits for its end.
 * The window has no tenant: it is the user's own sleep time, the same in each tenant. Only the user
 * sets it (through `quiet.set` in the app). The console has no endpoint for it.
 */
export const quietWindows = table('notify', 'quiet_windows', {
  userId: col.text().primaryKey(),
  /** An IANA time zone, for example `Europe/Berlin`. */
  timezone: col.text(),
  start: col.text(),
  end: col.text(),
  updatedAt: col.updatedAt(),
});

/**
 * Device addresses of the channels with capability `subscriptions` (webpush, expo). `address` is the
 * push endpoint (webpush) or the Expo push token. `keys` holds the webpush keys `{ p256dh, auth }`.
 * A row belongs to a user, or to a visitor before sign-in (`user_id` NULL, `visitor_id` set). The
 * fold hook moves a visitor's rows to the user at sign-in. `device_id` is the `auth` device that
 * subscribed: forgetting the device drops its rows.
 *
 * `<table>_owner` keeps one row per channel, address and user, for config `subscriptions.owners: 'many'`.
 * The unique index on `(channel, address)` keeps one owner per address. The next release drops it,
 * one release after the code stopped writing through it.
 */
export const subscriptions = table(
  'notify',
  'subscriptions',
  {
    id: col.id(),
    tenantId: uuid(),
    /** NULL for a visitor's row. */
    userId: col.text().nullable(),
    /** The `auth` visitor of a row before sign-in. */
    visitorId: uuid(),
    /** The `auth` device that subscribed. */
    deviceId: uuid(),
    channel: col.text(),
    address: col.text().personal(),
    keys: col.json<Record<string, string>>().nullable().personal(),
    userAgent: col.text().nullable().personal(),
    /** The SHA-256 of the secret of the app install, for a token channel. NULL: the token never moves by a secret. */
    installHash: col.text().nullable(),
    createdAt: col.createdAt(),
    /** The last save of the device. NULL: not saved since the column exists, so `created_at` counts. */
    savedAt: col.timestamp().nullable(),
    lastSentAt: col.timestamp().nullable(),
  },
  (t) => [
    uniqueIndex().on(t.channel, t.address),
    uniqueIndex(`${tableName('notify', 'subscriptions')}_owner`).on(t.channel, t.address, t.userId),
    index().on(t.userId, t.channel),
    index().on(t.visitorId),
    index().on(t.deviceId),
  ],
);

/**
 * One row per recipient, channel and address of a notification, or per digest. `source` is
 * `request:<notify() request id>` or `digest:<id>`, so a second run of one route job adds no row.
 * `payload` is the parsed payload, or `{ items }` for a digest. The message is rendered at send
 * time, so a copy fix reaches rows that wait.
 */
export const deliveries = table(
  'notify',
  'deliveries',
  {
    id: col.id(),
    tenantId: uuid(),
    source: col.text(),
    type: col.text(),
    userId: col.text(),
    channel: col.text(),
    address: col.text().personal(),
    locale: col.locale(),
    payload: col.json<unknown>().personal(),
    /** `<type>:<subject>:<user>:<channel>`. Null for a type without `dedupSubject`. */
    dedupKey: col.text().nullable(),
    /** `pending`, `sent`, `failed` or `skipped`. */
    state: col.text().default('pending'),
    /** Failed sends so far. */
    attempts: col.integer().default(0),
    /** Each new job of this row adds one. The job dedupe key holds it. */
    seq: col.integer().default(0),
    /** The earliest send time: now, the end of a quiet window, or a retry time. */
    availableAt: col.timestamp(),
    sentAt: col.timestamp().nullable(),
    providerId: col.text().nullable(),
    lastError: col.text().nullable(),
    /** When the later answer of the push service was read. NULL: not read, or the channel gives none. */
    receiptAt: col.timestamp().nullable(),
    /** `auto`, `instant` or `broadcast`. */
    sourceKind: col.text().default('instant'),
    /** True when the row counts for the cap across automatic types. */
    capped: col.bool().default(false),
    /** The campaign of a `broadcasts` row. NULL for every other row. */
    campaignId: uuid(),
    /** The open mark that links of the message carry (`lw_n`). The open beacon gives it back. */
    openMark: col.text().nullable(),
    openedAt: col.timestamp().nullable(),
    /** The conversion name of the type, for example `purchase`. NULL when the type names none. */
    conversion: col.text().nullable(),
    /** The id that the conversion is about, for example an order id. NULL when the type names none. */
    conversionSubject: col.text().nullable(),
    /** When the reader did the conversion after this delivery. */
    convertedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.source, t.userId, t.channel, t.address),
    index().on(t.dedupKey, t.createdAt),
    index().on(t.userId, t.channel, t.sentAt),
    index().on(t.state, t.availableAt),
    index().on(t.userId, t.capped, t.availableAt),
    index().on(t.campaignId),
    uniqueIndex().on(t.openMark),
    index().on(t.type, t.createdAt),
  ],
);

/**
 * Notifications that wait for a digest. A sweeper rolls the rows of one user, channel, address and
 * mode into one delivery and sets `deliveryId`.
 */
export const digestItems = table(
  'notify',
  'digest_items',
  {
    id: col.id(),
    tenantId: uuid(),
    source: col.text(),
    type: col.text(),
    userId: col.text(),
    channel: col.text(),
    address: col.text(),
    /** `hourly` or `daily`. */
    mode: col.text(),
    locale: col.locale(),
    timezone: col.text(),
    payload: col.json<unknown>(),
    dedupKey: col.text().nullable(),
    createdAt: col.createdAt(),
    /** The digest delivery. Null while the row waits. */
    deliveryId: uuid(),
  },
  (t) => [uniqueIndex().on(t.source, t.userId, t.channel, t.address), index().on(t.mode, t.deliveryId, t.createdAt), index().on(t.dedupKey, t.createdAt)],
);

/** The in-app feed. The `in-app` channel writes one row per delivery, with the delivery id as the row id. */
export const inbox = table(
  'notify',
  'inbox',
  {
    id: col.id(),
    tenantId: uuid(),
    userId: col.text(),
    type: col.text(),
    title: col.text().nullable(),
    body: col.text(),
    link: col.text().nullable(),
    data: col.json<Record<string, unknown>>().nullable(),
    readAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [index().on(t.userId, t.readAt), index().on(t.userId, t.createdAt)],
);

/**
 * The mutes of a user. A row stops one type, or one subject of a
 * type (`subject` is the `dedupSubject` of the payload), until `until` or for good. An empty
 * subject mutes the whole type. A mute has no tenant, like a quiet window.
 */
export const mutes = table(
  'notify',
  'mutes',
  {
    id: col.id(),
    userId: col.text(),
    type: col.text(),
    /** The `dedupSubject` of a payload, or `''` for the whole type. */
    subject: col.text().default(''),
    /** NULL: for good. */
    until: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex().on(t.userId, t.type, t.subject)],
);

/**
 * The answer of the browser to the web push prompt, one row per tenant and `auth` device. `outcome`
 * is `asked` (the prompt shows), `granted` or `denied`. A new prompt on the device sets `asked`
 * again. A row of a system notification without a tenant uses `DEFAULT_TENANT_ID`.
 */
export const pushPrompts = table(
  'notify',
  'push_prompts',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    deviceId: uuid().notNull(),
    /** The user of the device, or NULL for a visitor. */
    userId: col.text().nullable(),
    visitorId: uuid(),
    outcome: col.text(),
    askedAt: col.timestamp(),
    answeredAt: col.timestamp().nullable(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.deviceId), index().on(t.userId)],
);

/** Every table of the module, for `createTables` in tests. */
export const notifyTables = [preferences, quietWindows, subscriptions, deliveries, digestItems, inbox, mutes, pushPrompts];

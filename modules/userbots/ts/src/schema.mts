// The tables of `userbots`. Every `*_enc` column holds a value of the `secrets` sealed box, bound
// to the id of its row.
import { col, table } from '@launchwrighthq/db';
import { index, primaryKey, uniqueIndex } from 'drizzle-orm/pg-core';

/** The stored states. An active account with a `rest_until` in the future shows as `resting`. */
export const ACCOUNT_STATES = ['active', 'signed_out', 'banned', 'disabled'] as const;
export type AccountState = (typeof ACCOUNT_STATES)[number];

export const PEER_KINDS = ['user', 'bot', 'channel', 'group'] as const;
export type PeerKind = (typeof PEER_KINDS)[number];

/** One Telegram account. A NULL limit takes the config value. */
export const accounts = table(
  'userbots',
  'accounts',
  {
    id: col.id(),
    label: col.text(),
    /** The Telegram user id, in decimal digits. */
    tgUserId: col.text(),
    username: col.text().nullable(),
    phoneEnc: col.text(),
    /** The calling code and the last two digits. */
    phoneHint: col.text(),
    /** The ISO country code of the phone number. It picks the proxy exit. */
    country: col.text().nullable(),
    state: col.text().$type<AccountState>().default('active'),
    /** NULL after Telegram ended the session. */
    sessionEnc: col.text().nullable(),
    /** The Telegram app that the account signed in under. Its session works under no other app. */
    app: col.text(),
    leasedUntil: col.timestamp().nullable(),
    leasedBy: col.text().nullable(),
    /** The UTC day of both counters, as `YYYY-MM-DD`. */
    usageDay: col.text().nullable(),
    lookupsToday: col.integer().default(0),
    callsToday: col.integer().default(0),
    lastCallAt: col.timestamp().nullable(),
    restUntil: col.timestamp().nullable(),
    lookupsPerDay: col.integer().nullable(),
    callsPerDay: col.integer().nullable(),
    gapSeconds: col.integer().nullable(),
    lastOkAt: col.timestamp().nullable(),
    lastError: col.text().nullable(),
    lastErrorAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.label), uniqueIndex().on(t.tgUserId), index().on(t.state)],
);

/** One open sign-in. The id of a first sign-in becomes the id of its account, so both use one proxy exit. */
export const logins = table(
  'userbots',
  'logins',
  {
    id: col.id(),
    label: col.text(),
    phoneEnc: col.text(),
    codeHashEnc: col.text(),
    sessionEnc: col.text(),
    app: col.text(),
    /** The account that signs in again. NULL for a first sign-in. */
    accountId: col.ref(() => accounts.id, { onDelete: 'cascade' }).nullable(),
    createdBy: col.text().nullable(),
    expiresAt: col.timestamp(),
    /** A step runs until this time. Two connections on one session at once can end the session. */
    busyUntil: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [index().on(t.expiresAt), index().on(t.accountId)],
);

/** What one account resolved. An access hash works for the account that got it only. */
export const peers = table(
  'userbots',
  'peers',
  {
    accountId: col.ref(() => accounts.id, { onDelete: 'cascade' }),
    peerId: col.text(),
    /** The username in lower case when the account resolved it. */
    username: col.text().nullable(),
    kind: col.text().$type<PeerKind>(),
    accessHash: col.text(),
    resolvedAt: col.timestamp(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.peerId] }), index().on(t.peerId), index().on(t.username)],
);

export type AccountRow = typeof accounts.$inferSelect;
export type LoginRow = typeof logins.$inferSelect;
export type PeerRow = typeof peers.$inferSelect;

export const userbotsTables = [accounts, logins, peers];

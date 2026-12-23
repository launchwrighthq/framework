// Devices and visitors.
//
// A device is one client device key of one user, or of one visitor before sign-in. A visitor is
// the holder of the `__Host-lw_visitor` cookie. The table holds the SHA-256 of the cookie only.
import { col, table } from '@launchwrighthq/db';
import { index, uniqueIndex } from 'drizzle-orm/pg-core';
import type { Place } from './place.mts';
import { users } from './users.mts';

/** The first touch of a visitor: where the visit came from. Every field is optional. */
export interface FirstTouch {
  surface?: string;
  channel?: string;
  utm?: Record<string, string>;
  referrer?: string;
  clickId?: string;
  /** The path of the first page, without the query. */
  landing?: string;
  /** The `User-Agent` header of the first touch request. */
  userAgent?: string;
  /** The `start_param` of a checked Mini App `initData`. */
  startParam?: string;
}

export const visitors = table(
  'auth',
  'visitors',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** SHA-256 hex of the visitor cookie. */
    cookieHash: col.text().unique(),
    /** The user that the visitor became at sign-in. NULL while the visitor has no account. */
    userId: col.ref(() => users.id, { onDelete: 'set null' }).nullable(),
    /** The user that a Telegram confirm chose for this visitor. The poll of `handoff.wait` takes it in one UPDATE. */
    pendingUserId: col.text().nullable(),
    /** The session audience of the confirm that set `pendingUserId`. NULL: `default`. Only a poll of that audience takes it. */
    pendingAudience: col.text().nullable(),
    /** The continuation of the join that set `pendingUserId`. The poll that takes the user answers it. */
    pendingContinuation: col.json<Record<string, unknown>>().nullable(),
    firstTouch: col.json<FirstTouch>().default({}),
    /** A held referral, first touch wins. The project reads it at sign-up. */
    referral: col.json<Record<string, unknown>>().nullable(),
    createdAt: col.createdAt(),
    lastSeenAt: col.timestamp(),
    attachedAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.userId), index().on(t.lastSeenAt)],
);

export const devices = table(
  'auth',
  'devices',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** NULL while the device belongs to a visitor only. */
    userId: col.ref(() => users.id, { onDelete: 'cascade' }).nullable(),
    visitorId: col.ref(() => visitors.id, { onDelete: 'cascade' }).nullable(),
    /** The key that the client makes once and keeps (`deviceKey()` of `client`). */
    deviceKey: col.text(),
    /** `browser`, `pwa`, `miniapp`, `ios`, `android` or `console`. */
    surface: col.text().default('browser'),
    browser: col.text().nullable(),
    os: col.text().nullable(),
    /** `desktop`, `phone`, `tablet` or `unknown`. */
    form: col.text().default('unknown'),
    /** The `platform` of the Telegram client, for example `ios` or `tdesktop`. */
    tgPlatform: col.text().nullable(),
    appVersion: col.text().nullable(),
    userAgent: col.text().nullable().personal(),
    locale: col.text().nullable(),
    /** The IANA time zone of the device. */
    timezone: col.text().nullable().personal(),
    /** `client`, `edge` or `default`: where `timezone` came from. */
    tzSource: col.text().default('default'),
    firstPlace: col.json<Place>().default({}),
    lastPlace: col.json<Place>().default({}),
    /** A label that the user set, for example `Work laptop`. */
    name: col.text().nullable().personal(),
    sessionCount: col.integer().default(0),
    firstSeenAt: col.timestamp(),
    lastSeenAt: col.timestamp(),
    /** Set when the user forgot the device. A later report of the same key makes it new again. */
    forgottenAt: col.timestamp().nullable(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.userId, t.deviceKey), uniqueIndex().on(t.tenantId, t.visitorId, t.deviceKey), index().on(t.userId)],
);

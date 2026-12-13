// Sessions and trusted browsers.
//
// A session token and a trusted-browser token are stored as SHA-256 hex only. One live session
// per user and device: a new sign-in on the same device ends the old session as `replaced`.
import { col, table } from '@launchwrighthq/db';
import { index } from 'drizzle-orm/pg-core';
import { devices } from './devices.mts';
import type { Place } from './place.mts';
import { users } from './users.mts';

export const sessions = table(
  'auth',
  'sessions',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    userId: col.ref(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 hex of the token. The token itself is never stored. */
    tokenHash: col.text().unique(),
    /** `user`, `impersonation` or `login-as`. */
    kind: col.text().default('user'),
    /** The real user of an `impersonation` session, and the operator of a `login-as` session. */
    impersonatorId: col.text().nullable(),
    /** The sign-in method that made the session, for example `magic-link`. */
    method: col.text(),
    /** The place at sign-in. */
    place: col.json<Place>().default({}),
    /** The place of the last request from another address. NULL until the address changes. */
    lastPlace: col.json<Place>().nullable(),
    deviceId: col.ref(() => devices.id, { onDelete: 'set null' }).nullable(),
    /** `browser`, `pwa`, `miniapp`, `ios`, `android` or `console`. */
    surface: col.text().default('browser'),
    /** `cookie` or `bearer`. A bearer session reads only `Authorization: Session <token>`, a cookie session only the cookie. */
    transport: col.text().default('cookie'),
    /** False: a short session of `auth.sessions.shortMs`. */
    remember: col.bool().default(true),
    createdAt: col.createdAt(),
    lastSeenAt: col.timestamp(),
    /** The absolute expiry. The idle expiry is `last_seen_at` plus the idle TTL of the kind. */
    expiresAt: col.timestamp(),
    revokedAt: col.timestamp().nullable(),
    /** Why the session ended, for example `signed-out` or `replaced`. NULL while it is live. */
    endedReason: col.text().nullable(),
    /** The session audience: `default`, or a name of `auth.sessions.audiences`. */
    audience: col.text().default('default'),
    /** The console kind of a session that a console link opened. NULL for any other session. */
    consoleKind: col.text().nullable(),
    /** What the session acts for in its console kind, for example the id of an organisation. */
    principalId: col.text().nullable(),
    /** The idle TTL of this session in ms. NULL: the idle TTL of its kind and audience. */
    idleMs: col.integer().nullable(),
  },
  (t) => [index().on(t.userId), index().on(t.deviceId), index().on(t.consoleKind, t.principalId)],
);

export const trustedBrowsers = table(
  'auth',
  'trusted_browsers',
  {
    id: col.id(),
    userId: col.ref(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 hex of the cookie token. */
    tokenHash: col.text().unique(),
    place: col.json<Place>().default({}),
    /** The device of the browser. Forgetting the device or ending all sessions revokes the trust. */
    deviceId: col.ref(() => devices.id, { onDelete: 'set null' }).nullable(),
    createdAt: col.createdAt(),
    expiresAt: col.timestamp(),
    revokedAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.userId)],
);

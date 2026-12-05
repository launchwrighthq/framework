// Users and identities.
//
// A folded user stays as a tombstone: status `merged` and `merged_into_id`. The rule of one
// identity per provider and user is `auth.identities.onePerProvider`. Code enforces it, because a
// database index cannot follow a config key. Erasure wipes the columns marked `personal()`.
import { col, table } from '@launchwrighthq/db';
import { index, uniqueIndex } from 'drizzle-orm/pg-core';

export const users = table(
  'auth',
  'users',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** Lower case. NULL for a user who signed in without an email (Telegram). Unique per tenant. */
    email: col.text().nullable().personal(),
    displayName: col.text().personal().default(''),
    /** A BCP 47 tag, for example `en` or `pt-BR`. */
    locale: col.locale().default('en'),
    /**
     * `active`, `blocked` or `merged`. Only an `active` user signs in, and the guard refuses the
     * sessions of the others. A `merged` user is the tombstone of a fold: see `merged_into_id`.
     */
    status: col.text().default('active'),
    /** The IANA time zone that the user set, for example `Europe/Berlin`. NULL: not set. */
    timezone: col.text().nullable().personal(),
    /** The last time a session of the user was used, at most once per `auth.sessions.touchMs`. */
    lastSeenAt: col.timestamp().nullable(),
    /** The user that a merge kept, when status is `merged`. `UserRepository.canonical` follows it. */
    mergedIntoId: col.text().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.email)],
);

export const identities = table(
  'auth',
  'identities',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    userId: col.ref(() => users.id, { onDelete: 'cascade' }),
    /** `email`, `password`, `telegram`, `google`, or the name of a project method. */
    provider: col.text(),
    /** The id at the provider: a lower-case email, a Telegram user id, an OIDC `sub`. Never on an end-user answer. */
    subject: col.text().personal(),
    /** The email the provider gave, lower case. */
    email: col.text().nullable().personal(),
    emailVerified: col.bool().default(false),
    /** The scrypt hash of a `password` identity. NULL for every other provider. */
    secret: col.text().nullable().personal(),
    createdAt: col.createdAt(),
    lastUsedAt: col.timestamp().nullable(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.provider, t.subject), index().on(t.userId)],
);

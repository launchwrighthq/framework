// The sign-in challenges and the second factor.
//
// No table holds a token, a code or a password in plain text: a magic link token and a recovery
// code are SHA-256 hex, an email code an HMAC under `auth.secret`, and a TOTP secret is sealed.
import { col, table } from '@launchwrighthq/db';
import { index } from 'drizzle-orm/pg-core';
import { users } from './users.mts';

export const magicLinks = table(
  'auth',
  'magic_links',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** SHA-256 hex of the link token. */
    tokenHash: col.text().unique(),
    email: col.text(),
    /** The `email_codes` row of the same message. Using the code or the link ends both. NULL: a link alone. */
    challengeId: col.text().nullable(),
    /** The visitor that asked for the link. A sign-up in another browser keeps the referral of this visitor. */
    visitorId: col.text().nullable(),
    createdAt: col.createdAt(),
    expiresAt: col.timestamp(),
    usedAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.email)],
);

export const emailCodes = table(
  'auth',
  'email_codes',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    email: col.text(),
    /** HMAC-SHA256 hex of the code under `auth.secret`. Six digits are too few for a bare hash. */
    codeHash: col.text(),
    /** The visitor that asked for the code. A sign-up in another browser keeps the referral of this visitor. */
    visitorId: col.text().nullable(),
    attempts: col.integer().default(0),
    createdAt: col.createdAt(),
    expiresAt: col.timestamp(),
    /** Set on success, and when the attempts run out. */
    usedAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.email)],
);

export const totp = table('auth', 'totp', {
  userId: col
    .ref(() => users.id, { onDelete: 'cascade' })
    .primaryKey(),
  /** The base32 secret, sealed by `SEALED_BOX` with the AAD `auth_totp:<user id>`. */
  secret: col.text(),
  /** NULL until the first good code. An unconfirmed secret does not guard sign-in. */
  confirmedAt: col.timestamp().nullable(),
  /** The last 30-second step that matched. A code of that step or an older one is refused. */
  lastStep: col.integer().nullable(),
  createdAt: col.createdAt(),
});

export const recoveryCodes = table(
  'auth',
  'recovery_codes',
  {
    id: col.id(),
    userId: col.ref(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 hex of the normal form of the code. */
    codeHash: col.text(),
    usedAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
  },
  (t) => [index().on(t.userId)],
);

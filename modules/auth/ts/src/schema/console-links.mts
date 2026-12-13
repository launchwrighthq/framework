// The sign-in links of the console kinds. A link signs one user in to one console kind, once.
import { col, table } from '@launchwrighthq/db';
import { index } from 'drizzle-orm/pg-core';

/** What a console link is for. `mintedBy` is the operator who minted it, when an operator did. */
export interface ConsoleLinkIntent {
  mintedBy?: string;
  [key: string]: unknown;
}

/**
 * One-time sign-in links of a console kind. The token is 16 random bytes, and the table holds its
 * SHA-256 only. A spend is one UPDATE on hash, console kind, unspent and unexpired.
 */
export const consoleLinks = table(
  'auth',
  'console_links',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** SHA-256 hex of the token. */
    tokenHash: col.text().unique(),
    /** The link kind, for example `partner_login`. A console kind registers its link kinds. */
    kind: col.text(),
    /** The console kind whose enter route spends the link. */
    consoleKind: col.text(),
    /** The user that the link signs in. */
    userId: col.text(),
    /** What the session acts for in the console kind, for example the id of an organisation. */
    principalId: col.text().nullable(),
    intent: col.json<ConsoleLinkIntent>().default({}),
    createdAt: col.createdAt(),
    expiresAt: col.timestamp(),
    spentAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.userId), index().on(t.expiresAt)],
);

// Link tokens, the account ledger and the auth events.
import { col, table } from '@launchwrighthq/db';
import { index } from 'drizzle-orm/pg-core';
import type { Place } from './place.mts';

/**
 * One-time tokens. Kinds: `connect`, `web-login`, `pwa-claim`, `visitor-sign-in`, `app-link`,
 * `password-reset` and `invite`. The table holds the SHA-256 of the token only. A spend is one
 * UPDATE on hash, kind, unspent and unexpired.
 */
export const linkTokens = table(
  'auth',
  'link_tokens',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** SHA-256 hex of the token. */
    tokenHash: col.text().unique(),
    kind: col.text(),
    /** The user that minted the token, or the user it signs in. */
    userId: col.text().nullable(),
    visitorId: col.text().nullable(),
    /**
     * The session audience of the user that minted the token. A handoff claim opens a session
     * only in this audience. NULL: a token without one, claimable in `default` only.
     */
    audience: col.text().nullable(),
    /** What the token is for, for example `link` or `sign-in`. */
    intent: col.text().nullable(),
    /** Data of the start that the end of a handoff or a link answers to the client, and the data of an invite. */
    continuation: col.json<Record<string, unknown>>().nullable(),
    createdAt: col.createdAt(),
    expiresAt: col.timestamp(),
    consumedAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.kind), index().on(t.expiresAt)],
);

/** The step names and the plan of one merge. */
export interface MergePlan {
  /** The fold hooks in order, by module name. */
  hooks: string[];
  /** The keeper weights that `rank` gave, by user id. */
  weights: Record<string, number>;
  /** The session of the caller that the merge keeps. A resume reads it here. */
  keepSessionId?: string;
  /** The continuation of the link, for the fold hooks of a resume. The last step removes it. */
  continuation?: Record<string, unknown>;
}

/** The account ledger: one row per merge of two users. */
export const merges = table(
  'auth',
  'merges',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    fromUserId: col.text(),
    intoUserId: col.text(),
    /** `link`, `email` or `console`. */
    origin: col.text(),
    /** The user id of the actor, or `system`. */
    actor: col.text(),
    plan: col.json<MergePlan>(),
    /** `running`, `done` or `failed`. */
    state: col.text().default('running'),
    /** The fold hooks that are done, by module name, then `core` for the auth rows. */
    stepsDone: col.json<string[]>().default([]),
    error: col.text().nullable(),
    startedAt: col.timestamp(),
    finishedAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.fromUserId), index().on(t.tenantId, t.intoUserId)],
);

/**
 * What a user may see of their own account: `sign-in`, `sign-in.failed`, `locked`,
 * `session.ended`, `device.new`, `identity.linked`, `identity.unlinked`, `merged`, `totp.on`,
 * `totp.off` and `recovery.used`. Rows are purged after `auth.events.retentionDays`. `audit` keeps
 * the operator mutations.
 */
export const events = table(
  'auth',
  'events',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    at: col.timestamp(),
    kind: col.text(),
    userId: col.text().nullable(),
    sessionId: col.text().nullable(),
    deviceId: col.text().nullable(),
    place: col.json<Place>().default({}),
    /** Facts of the kind, for example the provider of `identity.linked` or the reason of `session.ended`. Never a secret. */
    detail: col.json<Record<string, unknown>>().default({}),
  },
  (t) => [index().on(t.tenantId, t.userId, t.at), index().on(t.at)],
);

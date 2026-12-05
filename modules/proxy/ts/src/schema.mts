// The pool tables. Physical names are `proxy_exits`, `proxy_assignments` and
// `proxy_bans` unless the table map renames them.
import { col, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { bigserial, index, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const at = () => timestamp({ withTimezone: true, mode: 'date' });

/**
 * One row per exit of one profile. `id` is `<profile>:<external_id>`. `secret` holds the proxy
 * password sealed by the `secrets` sealed box with the AAD `proxy.exits.secret:<id>`.
 */
export const proxyExits = table(
  'proxy',
  'exits',
  {
    id: col.text().primaryKey(),
    profile: col.text(),
    driver: col.text(),
    plan: text(),
    externalId: col.text(),
    scheme: col.text(),
    host: col.text(),
    port: col.integer(),
    exitIp: text(),
    country: text(),
    username: text(),
    secret: text(),
    valid: col.bool().default(true),
    expiresAt: at(),
    revision: col.integer().default(1),
    lastSeenAt: col.createdAt(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.profile, t.externalId), index().on(t.profile, t.country).where(sql`valid`)],
);

/** One row per holder per task. A released row stays as history with its reason. */
export const proxyAssignments = table(
  'proxy',
  'assignments',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    exitId: col.text().references(() => proxyExits.id),
    task: col.text(),
    holder: col.text(),
    assignedAt: col.timestamp(),
    releasedAt: at(),
    /** `exit_invalid`, `exit_expired`, `banned`, `chain_changed` or `released`. */
    releaseReason: text(),
  },
  (t) => [
    uniqueIndex().on(t.task, t.holder).where(sql`released_at is null`),
    index().on(t.task, t.exitId).where(sql`released_at is null`),
    index().on(t.task, t.holder, t.releasedAt.desc()),
  ],
);

/** An exit that one task never uses again. `subject` `''` bans it for the whole task. */
export const proxyBans = table(
  'proxy',
  'bans',
  {
    exitId: col.text().references(() => proxyExits.id),
    task: col.text(),
    subject: col.text().default(''),
    reason: col.text(),
    bannedAt: col.timestamp(),
  },
  (t) => [primaryKey({ columns: [t.exitId, t.task, t.subject] })],
);

/** Every table of the module, for `createTables` and the schema merge. */
export const proxyTables = [proxyExits, proxyAssignments, proxyBans];

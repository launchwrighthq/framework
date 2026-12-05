// The audit table. Its physical name is `audit_log` unless the table map renames it.
import { col, table } from '@launchwrighthq/db';
import { index } from 'drizzle-orm/pg-core';

/**
 * One row per mutation. Rows are append-only: the module has no update or delete API, only
 * `prune(olderThan)` for retention. `before` and `after` hold only the changed keys, redacted.
 */
export const auditLog = table(
  'audit',
  'log',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    at: col.createdAt(),
    /** The user the request acts as. During impersonation, the impersonated user. */
    actorId: col.text(),
    /** The real user during impersonation. Null otherwise. */
    impersonatorId: col.text().nullable(),
    /** The channel: `session`, `api-key`, `mcp` or `system`. */
    via: col.text().nullable(),
    /** A dotted verb, for example `notes.publish`. */
    action: col.text(),
    /** What changed. Null for a row with no entity, such as a system event. */
    entity: col.text().nullable(),
    entityId: col.text().nullable(),
    before: col.json<unknown>().nullable(),
    after: col.json<unknown>().nullable(),
    meta: col.json<Record<string, unknown>>().nullable(),
    /** The reason the actor gave, for example in a reason dialog. */
    reason: col.text().nullable(),
    /** The client address of the request that made the change. */
    ip: col.text().nullable().personal(),
  },
  (t) => [index().on(t.tenantId, t.at), index().on(t.entity, t.entityId), index().on(t.actorId, t.at)],
);

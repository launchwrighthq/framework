// The table of `approvals`. Its physical name is `approvals_requests`
// unless the table map renames it.
import { col, table } from '@launchwrighthq/db';
import { index } from 'drizzle-orm/pg-core';

/**
 * One row per approval request. `state` changes only through the guarded transition of
 * `ApprovalService`: `pending` to `approved`, `rejected` or `cancelled`.
 */
export const requests = table(
  'approvals',
  'requests',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** The name of the kind, for example `broadcasts.send`. */
    kind: col.text(),
    /** The payload after the kind's schema parsed it. */
    payload: col.json<unknown>(),
    /** `pending`, `approved`, `rejected` or `cancelled`. */
    state: col.text().default('pending'),
    /** The user id of the requester. */
    requestedBy: col.text(),
    /** The user id of the reviewer. Null while pending and for a cancelled request. */
    reviewedBy: col.text().nullable(),
    /** The reason that the reviewer gave. */
    reason: col.text().nullable(),
    /** The error of the last failed `apply`. Cleared when the request is approved. */
    lastError: col.text().nullable(),
    lastErrorAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    /** When the request left `pending`. */
    decidedAt: col.timestamp().nullable(),
  },
  (t) => [index().on(t.tenantId, t.state, t.kind), index().on(t.tenantId, t.createdAt)],
);

// The table of `approvals`. Its physical name is `approvals_requests`
// unless the table map renames it.
import { col, table } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { index, uniqueIndex } from 'drizzle-orm/pg-core';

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
    /** The organisation of the request, such as a partner id. Null for a kind without `org`. */
    orgId: col.text().nullable(),
    /** The subject of the request. One pending request per tenant, kind and subject. */
    subject: col.text().nullable(),
    /** The error of the last failed `apply`. Cleared when the request is approved. */
    lastError: col.text().nullable(),
    lastErrorAt: col.timestamp().nullable(),
    /** The user ids that got the staff notice of the new request. A user id enters with its send. */
    noticesSent: col.json<string[]>().default([]),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    /** When the request left `pending`. */
    decidedAt: col.timestamp().nullable(),
  },
  (t) => [
    index().on(t.tenantId, t.state, t.kind),
    index().on(t.tenantId, t.createdAt),
    index('approvals_requests_org').on(t.tenantId, t.orgId, t.createdAt).where(sql`org_id is not null`),
    uniqueIndex('approvals_requests_open_subject').on(t.tenantId, t.kind, t.subject).where(sql`state = 'pending' and subject is not null`),
  ],
);

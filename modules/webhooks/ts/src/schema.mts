// The tables of `webhooks`. Their physical names are
// `webhooks_endpoints` and `webhooks_deliveries` unless the table map renames them.
import { col, table } from '@launchwrighthq/db';
import { index, unique } from 'drizzle-orm/pg-core';

/** The states of a delivery. `pending` covers the first attempt and each scheduled retry. */
export const DELIVERY_STATUSES = ['pending', 'delivered', 'failed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** One receiver URL of a tenant. */
export const endpoints = table(
  'webhooks',
  'endpoints',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    url: col.text(),
    /** Event names, `<prefix>.*` patterns, or `*` for every event. */
    events: col.json<string[]>(),
    description: col.text().nullable(),
    /** The signing secret, sealed with `SealedBox` and the AAD `webhooks.endpoints.secret:<id>`. */
    secret: col.text(),
    /** False stops new deliveries. The owner sets it. */
    active: col.bool().default(true),
    /** True after `webhooks.failingAfter` failed attempts in a row. A delivered attempt clears it. */
    failing: col.bool().default(false),
    consecutiveFailures: col.integer().default(0),
    failingSince: col.timestamp().nullable(),
    /** The user id that created the endpoint. */
    createdBy: col.text(),
    /** The kind of the owner inside the tenant, for example `account` or `api_key`. Null: the tenant. */
    ownerKind: col.text().nullable(),
    /** The id of the owner. Set with `ownerKind`. */
    ownerId: col.text().nullable(),
    /** The time the service turned the endpoint off (`disableOn`, `autoDisable`, a patch with `disabledReason`). */
    disabledAt: col.timestamp().nullable(),
    /** Why: `status_<code>`, `failures`, their name in `webhooks.disableReasons`, or the reason of the patch. */
    disabledReason: col.text().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [index().on(t.tenantId, t.active), index().on(t.tenantId, t.ownerKind, t.ownerId)],
);

/**
 * One event for one endpoint. The row is the delivery log: each attempt updates it. Retries and a
 * resend keep the id, so the `Lw-Delivery` header stays the same and a receiver can dedupe on it.
 */
export const deliveries = table(
  'webhooks',
  'deliveries',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    endpointId: col.ref(() => endpoints.id, { onDelete: 'cascade' }),
    /** The `id` field of the body. All deliveries of one published event share it. */
    eventId: col.text(),
    /** The event name, sent as `Lw-Event`. */
    event: col.text(),
    /** The exact body that each attempt sends and signs. Null for an event with a payload resolver. */
    body: col.text().nullable(),
    /** The reference that the payload resolver of the event reads at each attempt. Null without a resolver. */
    ref: col.json<unknown>().nullable(),
    /** The attempts made so far. A resend sets it to 0. */
    attempt: col.integer().default(0),
    status: col.text().$type<DeliveryStatus>().default('pending'),
    /** The HTTP status of the last attempt. Null when no answer came. */
    responseCode: col.integer().nullable(),
    /** The time of the last attempt, in milliseconds. */
    durationMs: col.integer().nullable(),
    /** A short, safe summary of the last failure. It names the host, never the path or the query. */
    error: col.text().nullable(),
    /** The time of the next attempt while `pending`. Null when no attempt is due. */
    nextAttemptAt: col.timestamp().nullable(),
    lastAttemptAt: col.timestamp().nullable(),
    deliveredAt: col.timestamp().nullable(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [unique().on(t.endpointId, t.eventId), index().on(t.tenantId, t.endpointId, t.createdAt), index().on(t.tenantId, t.status), index().on(t.status, t.deliveredAt)],
);

export type EndpointRow = typeof endpoints.$inferSelect;
export type DeliveryRow = typeof deliveries.$inferSelect;

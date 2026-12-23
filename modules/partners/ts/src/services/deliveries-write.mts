// The writes of one attempt: the outcome on the delivery row, the attempt row, the pause of the
// queue of the partner, and the job of the next attempt, in one transaction. Each write is a
// compare-and-set on the attempt count that the worker read, so a second worker on the same row
// changes nothing.
import type { Db } from '@launchwrighthq/db';
import { and, eq, max, min, sql } from 'drizzle-orm';
import type { PixelOutcome } from '../drivers/pixel/contract.mts';
import { deliveries, deliveryAttempts, deliveryPauses, type DeliveryRow } from '../schema.mts';
import type { Attempted } from './deliveries-send.mts';
import { openDeliveries } from './deliveries-state.mts';
import type { DeliveryQueue, SendOutcome } from './integrations-tokens.mts';

/** The attempts of one delivery before it fails. A 429 with `Retry-After` spends none, for `THROTTLED_MAX_MS` at most. */
export const MAX_ATTEMPTS = 8;
/** The first retry waits about 30 s, and no retry waits more than 6 hours. */
export const RETRY_BASE_MS = 30_000;
export const RETRY_MAX_MS = 6 * 3_600_000;
/** A delivery that gets a 429 this long after its first attempt fails, also when no attempt is spent. */
export const THROTTLED_MAX_MS = 72 * 3_600_000;
/** The most deliveries of one partner that run at once, over every replica. */
export const DELIVERIES_AT_ONCE = 4;
/** How long a worker holds a delivery while it sends. */
export const LEASE_MS = 60_000;

/** The wait after failed attempt `n` (1 is the first): `min(6 h, 30 s * 2^(n - 1))` times random(0.5, 1.0). */
export function retryDelayMs(n: number, random: () => number): number {
  const exp = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, n - 1));
  return Math.round(exp * (0.5 + 0.5 * random()));
}

export interface WriteDeps {
  queue: () => DeliveryQueue;
  random: () => number;
}

type Outcome = SendOutcome | PixelOutcome;

const tookOf = (o: Outcome): number => ('durationMs' in o ? o.durationMs : o.tookMs);
const errorOf = (o: Outcome): string | null => (o.kind === 'delivered' ? null : (o.error ?? `HTTP ${o.status ?? 'none'}`));

/** A value without the NUL characters of its texts: Postgres stores none in a `text` or a `jsonb`. */
function storable<T>(value: T): T {
  if (typeof value === 'string') return value.replaceAll('\u0000', '') as T;
  if (Array.isArray(value)) return value.map(storable) as T;
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [storable(k), storable(v)])) as T;
}

/** Writes one attempt row, numbered after the last one of the delivery. */
export async function insertAttempt(tx: Db, d: DeliveryRow, outcome: string, o: Outcome, request: Record<string, unknown> | null, at: Date): Promise<void> {
  const [last] = await tx.select({ n: max(deliveryAttempts.n) }).from(deliveryAttempts).where(eq(deliveryAttempts.deliveryId, d.id));
  await tx.insert(deliveryAttempts).values({
    tenantId: d.tenantId,
    deliveryId: d.id,
    n: (last?.n ?? 0) + 1,
    at,
    outcome,
    status: o.status,
    tookMs: tookOf(o),
    error: storable(errorOf(o)),
    request: storable(request),
    responseHeaders: storable(o.response?.headers ?? null),
    responseBody: storable(o.response?.body ?? null),
  });
}

/** The row of `d` while it is still open at the attempt count that the worker read. */
const held = (d: DeliveryRow) => and(eq(deliveries.id, d.id), eq(deliveries.attempts, d.attempts), openDeliveries);

/** Holds every delivery of the partner until `until`. A later pause wins over an earlier one. */
export async function pausePartner(tx: Db, d: DeliveryRow, until: Date, reason: string): Promise<void> {
  await tx
    .insert(deliveryPauses)
    .values({ tenantId: d.tenantId, partnerId: d.partnerId, until, reason })
    .onConflictDoUpdate({ target: deliveryPauses.partnerId, set: { until: sql`greatest(${deliveryPauses.until}, excluded.until)`, reason, updatedAt: sql`now()` } });
}

/** True when the first attempt of the delivery is `THROTTLED_MAX_MS` old or older. */
async function throttledTooLong(tx: Db, d: DeliveryRow, now: Date): Promise<boolean> {
  const [first] = await tx.select({ at: min(deliveryAttempts.at) }).from(deliveryAttempts).where(and(eq(deliveryAttempts.tenantId, d.tenantId), eq(deliveryAttempts.deliveryId, d.id)));
  return first?.at != null && now.getTime() - first.at.getTime() >= THROTTLED_MAX_MS;
}

/** Writes the outcome of a send. Gives the time of the next attempt, or null when none follows. */
async function recordSent(tx: Db, d: DeliveryRow, a: Extract<Attempted, { kind: 'sent' }>, now: Date, deps: WriteDeps): Promise<Date | null> {
  const { outcome: o, request, deliveredTo = d.deliveredTo } = a;
  const attempts = d.attempts + 1;
  if (o.kind === 'delivered') {
    const done = await tx.update(deliveries).set({ attempts, deliveredTo, deliveredAt: now, lastStatus: o.status, lastError: null, leaseUntil: null }).where(held(d)).returning({ id: deliveries.id });
    if (done.length > 0) await insertAttempt(tx, d, 'delivered', o, request, now);
    return null;
  }
  if (o.kind === 'permanent') {
    const done = await tx.update(deliveries).set({ attempts, deliveredTo, deadAt: now, lastStatus: o.status, lastError: errorOf(o), leaseUntil: null }).where(held(d)).returning({ id: deliveries.id });
    if (done.length > 0) await insertAttempt(tx, d, 'permanent', o, request, now);
    return null;
  }
  if (o.status === 429) {
    const wait = Math.min(o.retryAfterMs ?? retryDelayMs(attempts, deps.random), RETRY_MAX_MS);
    const until = new Date(now.getTime() + wait);
    const spent = o.retryAfterMs === undefined ? attempts : d.attempts;
    const dead = spent >= MAX_ATTEMPTS || (await throttledTooLong(tx, d, now));
    const done = await tx
      .update(deliveries)
      .set({ attempts: spent, deliveredTo, lastStatus: 429, lastError: errorOf(o), nextAttemptAt: until, deadAt: dead ? now : null, leaseUntil: null })
      .where(held(d))
      .returning({ id: deliveries.id });
    if (done.length === 0) return null;
    await pausePartner(tx, d, until, `429 from the receiver of delivery ${d.id}`);
    await insertAttempt(tx, d, 'paused', o, request, now);
    return dead ? null : until;
  }
  const dead = attempts >= MAX_ATTEMPTS;
  const next = new Date(now.getTime() + retryDelayMs(attempts, deps.random));
  const done = await tx
    .update(deliveries)
    .set({ attempts, deliveredTo, lastStatus: o.status, lastError: errorOf(o), nextAttemptAt: dead ? d.nextAttemptAt : next, deadAt: dead ? now : null, leaseUntil: null })
    .where(held(d))
    .returning({ id: deliveries.id });
  if (done.length === 0) return null;
  await insertAttempt(tx, d, 'retry', o, request, now);
  return dead ? null : next;
}

/**
 * Writes what one attempt gave and queues the next attempt in the same transaction. A wait and a
 * pause give the lease back; a pause moves the due time to the end of the pause.
 */
export async function recordAttempt(tx: Db, d: DeliveryRow, a: Attempted, now: Date, deps: WriteDeps): Promise<Date | null> {
  let next: Date | null = null;
  if (a.kind === 'waiting') {
    await tx.update(deliveries).set({ leaseUntil: null }).where(held(d));
  } else if (a.kind === 'paused') {
    await tx.update(deliveries).set({ leaseUntil: null, nextAttemptAt: a.until }).where(held(d));
    next = a.until;
  } else if (a.kind === 'closed') {
    await tx.update(deliveries).set({ deadAt: now, closedReason: a.reason, lastError: a.error, leaseUntil: null }).where(held(d));
  } else {
    next = await recordSent(tx, d, a, now, deps);
  }
  if (next !== null) {
    await tx.update(deliveries).set({ queuedAt: now }).where(eq(deliveries.id, d.id));
    await deps.queue().enqueue([{ deliveryId: d.id, tenantId: d.tenantId, runAt: next }], tx);
  }
  return next;
}

// The read side of deliveries: the grid of the Deliveries page, the drawer of one delivery with
// every attempt, the deliveries of the facts of the Events page, and the pause of the queue.
import type { Db } from '@launchwrighthq/db';
import { and, asc, count, desc, eq, gt, gte, inArray, lt, type SQL, sql } from 'drizzle-orm';
import { type AttemptRow, deliveries, deliveryAttempts, deliveryPauses, type DeliveryRow, facts, integrations, postbacks } from '../schema.mts';
import { partnerError } from './errors.mts';
import { clickIdOf } from './facts.mts';
import type { Window } from './facts-range.mts';
import { type DeliveryOutcome, OUTCOME_WHERE, outcomeOf } from './deliveries-state.mts';
import { postbackHost } from './postbacks-request.mts';

export interface DeliveryQuery {
  window: Window;
  outcome?: DeliveryOutcome;
  integrationId?: string;
  kinds?: readonly string[];
  linkId?: string;
  userId?: string;
  clickId?: string;
  page: number;
  pageSize: number;
}

export interface DeliveryView {
  id: string;
  factId: string;
  event: string;
  userId: string | null;
  clickId: string | null;
  linkId: string | null;
  integrationId: string;
  integrationName: string;
  postbackId: string | null;
  /** The host of the postback; the address can hold a token. */
  postbackHost: string | null;
  outcome: DeliveryOutcome;
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  nextAttemptAt: Date | null;
  closedReason: string | null;
  test: boolean;
  createdAt: Date;
}

export interface AttemptView {
  n: number;
  at: Date;
  outcome: string;
  status: number | null;
  tookMs: number | null;
  error: string | null;
  request: Record<string, unknown> | null;
  responseHeaders: Record<string, string> | null;
  responseBody: string | null;
}

const selection = {
  d: deliveries,
  integrationName: integrations.name,
  url: postbacks.url,
  userId: facts.userId,
  linkId: facts.linkId,
  payload: facts.payload,
  subject: facts.subject,
};

type Joined = { d: DeliveryRow; integrationName: string; url: string | null; userId: string | null; linkId: string | null; payload: Record<string, unknown> | null; subject: string | null };

function view(r: Joined): DeliveryView {
  const d = r.d;
  const outcome = outcomeOf(d);
  return {
    id: d.id,
    factId: d.factId,
    event: d.event,
    userId: r.userId,
    clickId: r.payload === null || r.subject === null ? null : clickIdOf({ payload: r.payload, subject: r.subject }),
    linkId: r.linkId,
    integrationId: d.integrationId,
    integrationName: r.integrationName,
    postbackId: d.postbackId,
    postbackHost: r.url === null ? null : postbackHost(r.url),
    outcome,
    attempts: d.attempts,
    lastStatus: d.lastStatus,
    lastError: d.lastError,
    nextAttemptAt: outcome === 'retrying' ? d.nextAttemptAt : null,
    closedReason: d.closedReason,
    test: d.test,
    createdAt: d.createdAt,
  };
}

const attemptView = (a: AttemptRow): AttemptView => ({
  n: a.n,
  at: a.at,
  outcome: a.outcome,
  status: a.status,
  tookMs: a.tookMs,
  error: a.error,
  request: a.request,
  responseHeaders: a.responseHeaders,
  responseBody: a.responseBody,
});

function where(partnerId: string, q: Omit<DeliveryQuery, 'page' | 'pageSize'>): SQL | undefined {
  return and(
    eq(deliveries.partnerId, partnerId),
    q.window.from === null ? undefined : gte(deliveries.createdAt, q.window.from),
    q.window.to === null ? undefined : lt(deliveries.createdAt, q.window.to),
    q.outcome === undefined ? undefined : OUTCOME_WHERE[q.outcome],
    q.integrationId === undefined ? undefined : eq(deliveries.integrationId, q.integrationId),
    q.kinds === undefined || q.kinds.length === 0 ? undefined : inArray(deliveries.event, [...q.kinds]),
    q.linkId === undefined ? undefined : eq(facts.linkId, q.linkId),
    q.userId === undefined ? undefined : eq(facts.userId, q.userId),
    q.clickId === undefined ? undefined : sql`(${facts.subject} = ${`k:${q.clickId}`} or ${facts.payload}->>'clickId' = ${q.clickId})`,
  );
}

const joined = (db: Db) =>
  db
    .select(selection)
    .from(deliveries)
    .innerJoin(integrations, eq(integrations.id, deliveries.integrationId))
    .leftJoin(postbacks, eq(postbacks.id, deliveries.postbackId))
    .leftJoin(facts, eq(facts.id, deliveries.factId));

/** One page of the deliveries of a partner, the newest first, and the count of all that match. */
export async function deliveryPage(db: Db, partnerId: string, q: DeliveryQuery): Promise<{ rows: DeliveryView[]; total: number }> {
  const w = where(partnerId, q);
  const [rows, [total]] = await Promise.all([
    joined(db)
      .where(w)
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    db.select({ n: count() }).from(deliveries).leftJoin(facts, eq(facts.id, deliveries.factId)).where(w),
  ]);
  return { rows: rows.map(view), total: total?.n ?? 0 };
}

/** One delivery of the partner with every attempt, the oldest first, or 404. */
export async function deliveryDetail(db: Db, partnerId: string, id: string): Promise<{ delivery: DeliveryView; attempts: AttemptView[] }> {
  const [row] = await joined(db).where(and(eq(deliveries.partnerId, partnerId), eq(deliveries.id, id)));
  if (row === undefined) throw partnerError(404, 'partners.delivery.unknown', `No delivery ${id}.`, { id });
  const attempts = await db.select().from(deliveryAttempts).where(eq(deliveryAttempts.deliveryId, id)).orderBy(asc(deliveryAttempts.n));
  return { delivery: view(row), attempts: attempts.map(attemptView) };
}

/** The deliveries of facts of the partner by fact id: the postback state chips of the Events page. */
export async function deliveriesOfFacts(db: Db, partnerId: string, factIds: readonly string[]): Promise<Map<string, DeliveryView[]>> {
  const out = new Map<string, DeliveryView[]>();
  if (factIds.length === 0) return out;
  const rows = await joined(db)
    .where(and(eq(deliveries.partnerId, partnerId), inArray(deliveries.factId, [...factIds])))
    .orderBy(asc(deliveries.createdAt), asc(deliveries.id));
  for (const r of rows.map(view)) out.set(r.factId, [...(out.get(r.factId) ?? []), r]);
  return out;
}

/** The pause of the queue of the partner, when one holds now. */
export async function pauseOf(db: Db, partnerId: string, now: Date): Promise<{ until: Date; reason: string } | null> {
  const [row] = await db
    .select({ until: deliveryPauses.until, reason: deliveryPauses.reason })
    .from(deliveryPauses)
    .where(and(eq(deliveryPauses.partnerId, partnerId), gt(deliveryPauses.until, now)));
  return row ?? null;
}

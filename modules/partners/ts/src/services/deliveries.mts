// The deliveries of the facts of a partner. Each new fact gets one delivery per active postback
// that sends its kind and one per active pixel or test integration whose map sends it, when the
// integration covers the link of the fact and the terms allow the kind. The rows and their jobs
// commit with the fact. A worker takes a delivery by a lease, so a second job of one delivery sends
// nothing, and the leases of a partner are the limit of what runs at once. Reconcile queues a due
// delivery whose job is lost.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, count, eq, gt, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { deliveries, deliveryAttempts, deliveryPauses, type DeliveryRow, type FactRow, integrations, type PartnerRow, partners, type PostbackRow, postbacks } from '../schema.mts';
import { partnerError } from './errors.mts';
import type { FactHook } from './facts.mts';
import { goalNumberOf } from './facts-kinds.mts';
import { type Attempted, attemptOnce, loadContext, type SendDeps } from './deliveries-send.mts';
import { type TestResult, testSend } from './deliveries-test.mts';
import { openDeliveries } from './deliveries-state.mts';
import { targetsOf } from './deliveries-targets.mts';
import { DELIVERIES_AT_ONCE, LEASE_MS, recordAttempt, type WriteDeps } from './deliveries-write.mts';
import type { IntegrationService } from './integrations.mts';
import { kindAllowed } from './integrations-rules.mts';
import type { DeliveryJob } from './integrations-tokens.mts';
import { thrownError } from './pixels.mts';

/** Reconcile queues a due delivery again when its job was queued this long ago. */
export const REQUEUE_AFTER_MS = 10 * 60_000;
/** The most deliveries of one reconcile pass. */
export const REQUEUE_BATCH = 500;
/** Attempt rows older than this lose their request and answer. */
export const ATTEMPT_BODY_DAYS = 30;
/** The lock class of a claim: two claims of one partner take turns. */
const CLAIM_LOCK = 740_214;
/** The wait of a delivery of a busy partner: 2 s at least, and 100 ms for each due delivery. */
const BUSY_WAIT_MS = 2000;
const BUSY_WAIT_EACH_MS = 100;
/** The most due deliveries that the wait counts. */
const BACKLOG_COUNTED = 1000;

export interface DeliveryDeps extends SendDeps, WriteDeps {
  integrations: IntegrationService;
  /** The goal kinds that the terms of the partner withhold. */
  withheldGoals: (db: Db, partner: PartnerRow) => Promise<ReadonlySet<string>>;
  audit: () => AuditLog;
  clock?: Clock;
}

export class DeliveryService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: DeliveryDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The fact hook: the deliveries of each new fact and their jobs, in the transaction of the fact. */
  factHook(): FactHook {
    return { name: 'partners.deliveries', recorded: (tx, fact) => this.fanOut(tx, fact).then(() => undefined) };
  }

  /** Writes the deliveries of a fact and queues their jobs. A second call writes nothing. Gives the new ids. */
  async fanOut(tx: Db, fact: FactRow): Promise<string[]> {
    const [partner] = await tx.select().from(partners).where(eq(partners.id, fact.partnerId));
    if (partner === undefined || partner.status === 'removed' || !kindAllowed(partner, fact.kind) || (await this.withheld(tx, partner, fact.kind))) return [];
    const targets = await targetsOf(tx, fact, this.deps.integrations.allowedKinds(partner));
    if (targets.length === 0) return [];
    const now = this.now();
    const made = await tx
      .insert(deliveries)
      .values(targets.map((t) => ({ tenantId: fact.tenantId, partnerId: partner.id, factId: fact.id, integrationId: t.integration.id, postbackId: t.postbackId, event: fact.kind, nextAttemptAt: now, queuedAt: now })))
      .onConflictDoNothing()
      .returning({ id: deliveries.id });
    if (made.length > 0) await this.deps.queue().enqueue(made.map((m) => ({ deliveryId: m.id, tenantId: fact.tenantId })), tx);
    return made.map((m) => m.id);
  }

  /** A goal on payments of a partner with the payments switch off does not leave. */
  private async withheld(db: Db, partner: PartnerRow, kind: string): Promise<boolean> {
    return goalNumberOf(kind) !== null && (await this.deps.withheldGoals(db, partner)).has(kind);
  }

  /**
   * Takes a due, open delivery by its lease. Null: another worker holds it or it is not due.
   * `busy`: the partner has the most deliveries that run; it holds the tenant. A lease in the future is a delivery that
   * runs, and the lock makes two replicas count one after the other.
   */
  private async claim(id: string, now: Date): Promise<DeliveryRow | { busy: string } | null> {
    const free = and(eq(deliveries.id, id), openDeliveries, lte(deliveries.nextAttemptAt, now), or(isNull(deliveries.leaseUntil), lt(deliveries.leaseUntil, now)));
    return this.db.transaction(async (tx) => {
      const [due] = await tx.select({ tenantId: deliveries.tenantId, partnerId: deliveries.partnerId }).from(deliveries).where(free);
      if (due === undefined) return null;
      await tx.execute(sql`select pg_advisory_xact_lock(${CLAIM_LOCK}::int, hashtext(${due.partnerId}))`);
      const [running] = await tx.select({ n: count() }).from(deliveries).where(and(eq(deliveries.tenantId, due.tenantId), eq(deliveries.partnerId, due.partnerId), gt(deliveries.leaseUntil, now)));
      if ((running?.n ?? 0) >= DELIVERIES_AT_ONCE) return { busy: due.tenantId };
      const [row] = await tx.update(deliveries).set({ leaseUntil: new Date(now.getTime() + LEASE_MS) }).where(and(eq(deliveries.tenantId, due.tenantId), free)).returning();
      return row ?? null;
    });
  }

  /**
   * Queues the job of a delivery again for a partner that is busy. The wait grows with the due
   * deliveries of the partner, so a long backlog does not poll the database all at once.
   */
  private async postpone(tenantId: string, id: string, now: Date): Promise<Date | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.update(deliveries).set({ queuedAt: now }).where(and(eq(deliveries.tenantId, tenantId), eq(deliveries.id, id), openDeliveries)).returning();
      if (row === undefined) return null;
      const waiting = tx.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.tenantId, tenantId), eq(deliveries.partnerId, row.partnerId), openDeliveries, lte(deliveries.nextAttemptAt, now))).limit(BACKLOG_COUNTED).as('waiting');
      const [due] = await tx.select({ n: count() }).from(waiting);
      const step = Math.max(BUSY_WAIT_MS, (due?.n ?? 0) * BUSY_WAIT_EACH_MS);
      const runAt = new Date(now.getTime() + Math.round(step * (0.5 + 0.5 * this.deps.random())));
      await this.deps.queue().enqueue([{ deliveryId: row.id, tenantId: row.tenantId, runAt }], tx);
      return runAt;
    });
  }

  /** What the send of a claimed delivery gives. Code that throws gives a retry with its error, so it spends an attempt. */
  private async run(claimed: DeliveryRow): Promise<Attempted> {
    try {
      const context = await loadContext(this.db, claimed, this.now());
      if (context === null) return { kind: 'closed', reason: 'integration gone', error: 'integration gone' };
      if (await this.withheld(this.db, context.partner, claimed.event)) return { kind: 'closed', reason: 'kind withdrawn', error: 'kind withdrawn' };
      return await attemptOnce(this.db, context, this.deps, this.deps.integrations.allowedKinds(context.partner), this.now());
    } catch (cause) {
      return { kind: 'sent', outcome: { kind: 'retry', status: null, error: thrownError(cause), durationMs: 0 }, request: null };
    }
  }

  /**
   * One attempt of one delivery: what the job `partners.deliver` runs. A delivery that is not due,
   * not open or held by another worker sends nothing, and one of a busy partner waits for its turn
   * and spends no attempt. Gives the time of the next attempt, or null.
   */
  async attempt(id: string): Promise<Date | null> {
    const claimed = await this.claim(id, this.now());
    if (claimed === null) return null;
    if ('busy' in claimed) return this.postpone(claimed.busy, id, this.now());
    const attempted = await this.run(claimed);
    return this.db.transaction((tx) => recordAttempt(tx, claimed, attempted, this.now(), this.deps));
  }

  /** Sends one test event of a kind through an integration, or through one postback of it. */
  async test(partner: PartnerRow, integrationId: string, kind: string, postbackId: string | null): Promise<TestResult> {
    const integration = await this.deps.integrations.row(this.db, partner.id, integrationId);
    let postback: PostbackRow | null = null;
    if (postbackId !== null) {
      const [row] = await this.db
        .select()
        .from(postbacks)
        .where(and(eq(postbacks.id, postbackId), eq(postbacks.integrationId, integration.id), isNull(postbacks.removedAt)));
      if (row === undefined) throw partnerError(404, 'partners.postback.unknown', `No postback ${postbackId}.`, { id: postbackId });
      postback = row;
    }
    return testSend(this.db, this.deps, partner, integration, postback, kind, this.now());
  }

  /**
   * Sends a failed or a waiting delivery again now, with one more attempt. A delivered, closed or
   * test delivery is refused with 409 `partners.delivery.not_resendable`.
   */
  async resend(partner: PartnerRow, id: string, actor: Actor): Promise<{ queued: true }> {
    return this.db.transaction(async (tx) => {
      const now = this.now();
      const [row] = await tx
        .update(deliveries)
        .set({ deadAt: null, lastError: null, nextAttemptAt: now, leaseUntil: null, queuedAt: now })
        .where(and(eq(deliveries.id, id), eq(deliveries.partnerId, partner.id), isNull(deliveries.deliveredAt), isNull(deliveries.closedReason), eq(deliveries.test, false)))
        .returning();
      if (row === undefined) throw partnerError(409, 'partners.delivery.not_resendable', `Delivery ${id} is delivered, closed, a test or not of this partner.`, { id });
      await this.deps.queue().enqueue([{ deliveryId: row.id, tenantId: row.tenantId }], tx);
      await this.deps.audit().record({ actor, action: 'partners.delivery.resend', entity: 'partners.delivery', entityId: row.id, before: null, after: { attempts: row.attempts }, tenantId: row.tenantId }, { tx });
      return { queued: true as const };
    });
  }

  /**
   * Queues the job of each open, due delivery whose partner, integration and postback are on, the
   * partner not paused, and whose job was never queued or was queued 10 minutes ago. The stamp is
   * one statement, so two replicas never queue one delivery twice. Gives the count.
   */
  async requeue(limit = REQUEUE_BATCH): Promise<number> {
    const now = this.now();
    const stale = new Date(now.getTime() - REQUEUE_AFTER_MS);
    const at = sql`${now.toISOString()}::timestamptz`;
    const due = sql`select d.id from ${deliveries} d
      join ${partners} p on p.id = d.partner_id and p.status = 'active'
      join ${integrations} i on i.id = d.integration_id and i.active and i.removed_at is null
      left join ${postbacks} b on b.id = d.postback_id
      where d.delivered_at is null and d.dead_at is null and d.next_attempt_at <= ${at}
        and (d.queued_at is null or d.queued_at < ${sql`${stale.toISOString()}::timestamptz`}) and (d.lease_until is null or d.lease_until < ${at})
        and (d.postback_id is null or (b.active and b.removed_at is null))
        and not exists (select 1 from ${deliveryPauses} z where z.partner_id = d.partner_id and z.until > ${at})
      order by d.next_attempt_at, d.id limit ${limit} for update of d skip locked`;
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(deliveries)
        .set({ queuedAt: now })
        .where(sql`${deliveries.id} in (${due})`)
        .returning({ id: deliveries.id, tenantId: deliveries.tenantId });
      const jobs: DeliveryJob[] = rows.map((r) => ({ deliveryId: r.id, tenantId: r.tenantId }));
      if (jobs.length > 0) await this.deps.queue().enqueue(jobs, tx);
      return jobs.length;
    });
  }

  /** Clears the request and the answer of attempt rows older than `days`, in batches. Keeps the rows. Gives the count. */
  async clearOldBodies(days = ATTEMPT_BODY_DAYS, batch = 1000): Promise<number> {
    const cutoff = new Date(this.now().getTime() - days * 86_400_000);
    let cleared = 0;
    for (;;) {
      const page = this.db
        .select({ id: deliveryAttempts.id })
        .from(deliveryAttempts)
        .where(and(lt(deliveryAttempts.at, cutoff), or(sql`${deliveryAttempts.request} is not null`, sql`${deliveryAttempts.responseHeaders} is not null`, sql`${deliveryAttempts.responseBody} is not null`)))
        .orderBy(asc(deliveryAttempts.id))
        .limit(batch);
      const rows = await this.db.update(deliveryAttempts).set({ request: null, responseHeaders: null, responseBody: null }).where(inArray(deliveryAttempts.id, page)).returning({ id: deliveryAttempts.id });
      cleared += rows.length;
      if (rows.length < batch) return cleared;
    }
  }
}

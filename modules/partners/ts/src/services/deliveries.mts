// The deliveries of the facts of a partner. Each new fact gets one delivery per active postback
// that sends its kind and one per active pixel or test integration whose map sends it, when the
// integration covers the link of the fact and the terms allow the kind. The rows and their jobs
// commit with the fact. A worker takes a delivery by a lease, so a second job of one delivery sends
// nothing; reconcile queues a due delivery whose job is lost.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { deliveries, deliveryAttempts, deliveryPauses, type DeliveryRow, type FactRow, integrationLinks, type IntegrationRow, integrations, type PartnerRow, partners, type PostbackRow, postbacks } from '../schema.mts';
import { partnerError } from './errors.mts';
import type { FactHook } from './facts.mts';
import { goalKind, goalNumberOf } from './facts-kinds.mts';
import { attemptOnce, loadContext, type SendDeps } from './deliveries-send.mts';
import { type TestResult, testSend } from './deliveries-test.mts';
import { openDeliveries } from './deliveries-state.mts';
import { LEASE_MS, recordAttempt, type WriteDeps } from './deliveries-write.mts';
import type { IntegrationService } from './integrations.mts';
import { goalsOfIntegrations, postbackSends } from './integrations-read.mts';
import { kindAllowed } from './integrations-rules.mts';
import type { DeliveryJob } from './integrations-tokens.mts';
import { rowFor } from './event-map.mts';
import { isPixelType, storedRows } from './pixels.mts';

/** Reconcile queues a due delivery again when its job was queued this long ago. */
export const REQUEUE_AFTER_MS = 10 * 60_000;
/** The most deliveries of one reconcile pass. */
export const REQUEUE_BATCH = 500;
/** Attempt rows older than this lose their request and answer. */
export const ATTEMPT_BODY_DAYS = 30;

export interface DeliveryDeps extends SendDeps, WriteDeps {
  integrations: IntegrationService;
  /** The goal kinds that the terms of the partner withhold. */
  withheldGoals: (db: Db, partner: PartnerRow) => Promise<ReadonlySet<string>>;
  audit: () => AuditLog;
  clock?: Clock;
}

/** One delivery that a fact needs: the integration, and the postback or null for a pixel or test integration. */
interface Target {
  integration: IntegrationRow;
  postbackId: string | null;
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
    const targets = await this.targets(tx, partner, fact);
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

  /** The active integrations and postbacks of the partner that cover the link of the fact and send its kind. */
  private async targets(tx: Db, partner: PartnerRow, fact: FactRow): Promise<Target[]> {
    const live = await tx
      .select()
      .from(integrations)
      .where(and(eq(integrations.partnerId, partner.id), eq(integrations.active, true), isNull(integrations.removedAt)));
    if (live.length === 0) return [];
    const ids = live.map((i) => i.id);
    const [covered, goalSets, posts] = await Promise.all([
      fact.linkId === null ? [] : tx.select({ id: integrationLinks.integrationId }).from(integrationLinks).where(and(inArray(integrationLinks.integrationId, ids), eq(integrationLinks.linkId, fact.linkId))),
      goalsOfIntegrations(tx, ids),
      tx.select().from(postbacks).where(and(inArray(postbacks.integrationId, ids), eq(postbacks.active, true), isNull(postbacks.removedAt))),
    ]);
    const every = this.deps.integrations.allowedKinds(partner);
    const goal = goalNumberOf(fact.kind);
    const out: Target[] = [];
    for (const integration of live) {
      if (!integration.allLinks && !covered.some((c) => c.id === integration.id)) continue;
      const numbers = goalSets.get(integration.id) ?? [];
      if (goal !== null && !numbers.includes(goal)) continue;
      if (integration.type === 'postbacks') {
        const all = [...every, ...numbers.map(goalKind)];
        for (const p of posts) if (p.integrationId === integration.id && postbackSends(p, all).includes(fact.kind)) out.push({ integration, postbackId: p.id });
      } else if (integration.type === 'test' || (isPixelType(integration.type) && rowFor(storedRows(integration.settings), fact.kind) !== null)) {
        out.push({ integration, postbackId: null });
      }
    }
    return out;
  }

  /** Takes a due, open delivery by its lease, or null when another worker holds it or it is not due. */
  private async claim(id: string, now: Date): Promise<DeliveryRow | null> {
    const [row] = await this.db
      .update(deliveries)
      .set({ leaseUntil: new Date(now.getTime() + LEASE_MS) })
      .where(and(eq(deliveries.id, id), openDeliveries, lte(deliveries.nextAttemptAt, now), or(isNull(deliveries.leaseUntil), lt(deliveries.leaseUntil, now))))
      .returning();
    return row ?? null;
  }

  /**
   * One attempt of one delivery: what the job `partners.deliver` runs. A delivery that is not due,
   * not open or held by another worker sends nothing. Gives the time of the next attempt, or null.
   */
  async attempt(id: string): Promise<Date | null> {
    const claimed = await this.claim(id, this.now());
    if (claimed === null) return null;
    const context = await loadContext(this.db, claimed, this.now());
    if (context === null) {
      return this.db.transaction((tx) => recordAttempt(tx, claimed, { kind: 'closed', reason: 'integration gone', error: 'integration gone' }, this.now(), this.deps));
    }
    if (await this.withheld(this.db, context.partner, claimed.event)) {
      return this.db.transaction((tx) => recordAttempt(tx, claimed, { kind: 'closed', reason: 'kind withdrawn', error: 'kind withdrawn' }, this.now(), this.deps));
    }
    const attempted = await attemptOnce(this.db, context, this.deps, this.deps.integrations.allowedKinds(context.partner), this.now());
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

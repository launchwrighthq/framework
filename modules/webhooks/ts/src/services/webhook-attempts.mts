// The attempt part of `WebhookService`: one signed HTTP attempt of a delivery, its outcome, the
// next attempt, the failure marks of the endpoint and the prune of old rows.
import { type Db, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { backoffMs, writeOutbox } from '@launchwrighthq/queue';
import { and, eq, lt, sql } from 'drizzle-orm';
import { endpointFailing, type EndpointFailingPayload } from '../events.mts';
import { deliveries, type DeliveryRow, endpoints, type EndpointRow } from '../schema.mts';
import { type AttemptOutcome, attemptDelivery } from './attempt.mts';
import type { ResolveContext } from './resolvers.mts';
import { bareHost, endpointUrlShape } from './url.mts';
import type { WebhookOutbox } from './webhook-outbox.mts';
import { publicEndpoint, secretAad, type WebhookStore } from './webhook-store.mts';
import type { Delivery } from './webhooks.mts';

type RecordChanges = Pick<DeliveryRow, 'status' | 'responseCode' | 'durationMs' | 'error' | 'nextAttemptAt'> & { deliveredAt?: Date | null };

/** What an attempt does before its HTTP call: send `body`, end the delivery, or wait `holdMs`. */
type Prepared = { kind: 'send'; body: string } | { kind: 'fail'; error: string } | { kind: 'hold'; error: string };

function safeHost(url: string): string {
  return URL.canParse(url) ? bareHost(new URL(url)) : '(unparseable)';
}

/** Runs the attempts of the deliveries. */
export class WebhookAttempts {
  constructor(
    private readonly store: WebhookStore,
    private readonly outbox: WebhookOutbox,
  ) {}

  /**
   * Runs attempt `attempt` of a delivery: the body of the `webhooks.deliver` job. It does nothing
   * when the delivery is gone, is not pending, or already ran this attempt. It records the outcome
   * and schedules the next attempt in one transaction. Returns the delivery after the attempt.
   */
  async deliver(tenantId: string, deliveryId: string, attempt: number): Promise<Delivery | undefined> {
    const delivery = await this.store.deliveriesOf(this.store.deps.db, tenantId).first(eq(deliveries.id, deliveryId));
    if (!delivery || delivery.status !== 'pending' || delivery.attempt !== attempt - 1) return undefined;
    const endpoint = await this.store.endpointsOf(this.store.deps.db, tenantId).first(eq(endpoints.id, delivery.endpointId));
    if (!endpoint) return undefined;
    const ready = await this.prepare(tenantId, endpoint, delivery);
    if (ready.kind === 'hold') return this.hold(tenantId, delivery, attempt, ready.error);
    // An endpoint that is off, or a source that is gone: the delivery ends, and the endpoint is not at fault.
    if (ready.kind === 'fail') return this.finish(tenantId, delivery, attempt, { status: 'failed', responseCode: null, durationMs: null, error: ready.error, nextAttemptAt: null });
    const outcome = await this.attempt(endpoint, delivery, ready.body);
    const now = new Date(this.store.deps.io.now());
    if (outcome.kind === 'delivered') {
      const row = await this.store.deps.db.transaction(async (tx) => {
        const done = await this.record(tx, tenantId, delivery, attempt, now, {
          status: 'delivered',
          responseCode: outcome.status,
          durationMs: outcome.durationMs,
          error: null,
          nextAttemptAt: null,
          deliveredAt: now,
        });
        if (done) await this.markHealthy(tx, tenantId, endpoint.id);
        return done;
      });
      return row;
    }
    this.store.deps.log?.warn('webhooks: delivery attempt failed', {
      deliveryId,
      endpointId: endpoint.id,
      host: safeHost(endpoint.url),
      attempt,
      status: outcome.status,
      outcome: outcome.kind,
    });
    const gone = outcome.status !== null && this.store.cfg.disableOn.includes(outcome.status);
    const retry = !gone && (outcome.kind === 'retry' || this.store.cfg.retry.on === 'any') && attempt < this.store.maxAttempts();
    const nextAt = retry ? this.nextAttemptAt(delivery, attempt, now, outcome.kind === 'retry' ? outcome.retryAfterMs : undefined) : null;
    return this.store.deps.db.transaction(async (tx) => {
      const row = await this.record(tx, tenantId, delivery, attempt, now, {
        status: retry ? 'pending' : 'failed',
        responseCode: outcome.status,
        durationMs: outcome.durationMs,
        error: outcome.error,
        nextAttemptAt: nextAt,
      });
      if (!row) return undefined;
      if (nextAt !== null) await this.outbox.enqueue(tx, tenantId, deliveryId, attempt + 1, nextAt);
      await this.markFailure(tx, tenantId, endpoint.id);
      if (gone) await this.disable(tx, tenantId, endpoint.id, `status_${outcome.status}`);
      else if (nextAt === null && this.store.cfg.autoDisable) await this.disable(tx, tenantId, endpoint.id, 'failures');
      return row;
    });
  }

  /**
   * Deletes the delivered rows of every tenant whose `delivered_at` is older than
   * `webhooks.retentionDays`. The job `webhooks.prune` calls it. Returns the count.
   */
  async prune(opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return new WebhookAttempts(withTx(this.store, opts.tx, 'deps.db'), this.outbox).prune();
    const before = new Date(this.store.deps.io.now() - this.store.cfg.retentionDays * 86_400_000);
    const gone = await this.store.deps.db
      .delete(deliveries)
      .where(and(eq(deliveries.status, 'delivered'), lt(deliveries.deliveredAt, before)))
      .returning({ id: deliveries.id });
    return gone.length;
  }

  /**
   * The due time of attempt `attempt + 1`. With `retry.scheduleMs`, it counts from the creation or
   * the resend, which the due time of this attempt less its delay gives. Else the `Retry-After`
   * wait or the backoff, from `now`.
   */
  nextAttemptAt(delivery: DeliveryRow, attempt: number, now: Date, retryAfterMs: number | undefined): Date {
    const schedule = this.store.cfg.retry?.scheduleMs;
    if (schedule === undefined) {
      return new Date(now.getTime() + (retryAfterMs ?? backoffMs(attempt, this.store.cfg.backoff, () => this.store.deps.io.random())));
    }
    const start = (delivery.nextAttemptAt ?? delivery.createdAt).getTime() - (schedule[attempt - 1] ?? 0);
    return new Date(start + (schedule[attempt] ?? 0));
  }

  /**
   * Turns an endpoint off with a reason: `status_<code>` (`disableOn`) or `failures`
   * (`autoDisable`), renamed by `webhooks.disableReasons`.
   */
  async disable(tx: Db, tenantId: string, endpointId: string, moduleReason: string): Promise<void> {
    const reason = this.store.cfg.disableReasons?.[moduleReason] ?? moduleReason;
    const [row] = await this.store.endpointsOf(tx, tenantId).update(
      { active: false, disabledAt: new Date(this.store.deps.io.now()), disabledReason: reason },
      eq(endpoints.id, endpointId),
      eq(endpoints.active, true),
    );
    if (row) this.store.deps.log?.warn('webhooks: endpoint turned off', { endpointId, tenantId, reason });
  }

  /**
   * What this attempt does before its HTTP call. It sends the stored body, or the body that the
   * resolver of the event builds now. An endpoint that is off or that the gate refuses gives the
   * kind of `webhooks.inactive`. A resolver that finds no source fails. A gate or a resolver that
   * throws holds the attempt.
   */
  async prepare(tenantId: string, endpoint: EndpointRow, delivery: DeliveryRow): Promise<Prepared> {
    const ctx: ResolveContext = { tenantId, deliveryId: delivery.id, event: delivery.event };
    const inactive = this.store.cfg.inactive;
    if (!endpoint.active) return { kind: inactive, error: 'webhooks.endpoint.inactive: the endpoint is turned off' };
    const gate = this.store.gate;
    if (gate !== undefined) {
      const open = await this.guarded('gate', ctx, () => gate(publicEndpoint(endpoint), ctx));
      if ('error' in open) return { kind: 'hold', error: open.error };
      if (!open.value) return { kind: inactive, error: 'webhooks.endpoint.gated: the gate refused the endpoint' };
    }
    if (delivery.body !== null) return { kind: 'send', body: delivery.body };
    const resolve = this.store.resolvers.get(delivery.event);
    if (resolve === undefined) {
      throw new LaunchwrightError('webhooks.resolver.missing', `Webhook delivery ${delivery.id} of event "${delivery.event}" has no stored body, and the event has no resolver.`, {
        context: { deliveryId: delivery.id, event: delivery.event },
      });
    }
    const data = await this.guarded('resolver', ctx, () => resolve(delivery.ref, ctx));
    if ('error' in data) return { kind: 'hold', error: data.error };
    if (data.value === null || data.value === undefined) return { kind: 'fail', error: 'webhooks.source.gone: the resolver found no source' };
    return { kind: 'send', body: this.outbox.renderBody(delivery.eventId, delivery.event, delivery.id, delivery.createdAt.toISOString(), data.value) };
  }

  /** Runs a gate or a resolver of the project. An error goes to the log, and its result is the error text of a hold. */
  private async guarded<T>(what: 'gate' | 'resolver', ctx: ResolveContext, fn: () => T | Promise<T>): Promise<{ value: T } | { error: string }> {
    try {
      return { value: await fn() };
    } catch (cause) {
      this.store.deps.log?.warn(`webhooks: the ${what} threw, so the attempt waits`, { ...ctx, error: messageOf(cause) });
      return { error: `webhooks.${what}.failed: the ${what} threw` };
    }
  }

  /**
   * Holds attempt `attempt`: the same attempt runs again after `webhooks.holdMs`. The attempt count,
   * the due time and the failure count stay, and `error` says why. A compare-and-set as in `record`.
   */
  async hold(tenantId: string, delivery: DeliveryRow, attempt: number, error: string): Promise<Delivery | undefined> {
    const at = new Date(this.store.deps.io.now() + this.store.cfg.holdMs);
    return this.store.deps.db.transaction(async (tx) => {
      const [row] = await this.store.deliveriesOf(tx, tenantId).update({ error }, eq(deliveries.id, delivery.id), eq(deliveries.status, 'pending'), eq(deliveries.attempt, attempt - 1));
      // The running job keeps the dedupe key of this attempt, so the held job needs a key of its own.
      if (row) await this.outbox.enqueue(tx, tenantId, delivery.id, attempt, at, `${delivery.id}:${attempt}:${at.getTime()}`);
      return row;
    });
  }

  /** The HTTP attempt with `body`. */
  async attempt(endpoint: EndpointRow, delivery: Pick<DeliveryRow, 'id' | 'event'>, body: string): Promise<AttemptOutcome> {
    let secret: string;
    try {
      endpointUrlShape(endpoint.url, this.store.cfg.allowHttp);
      secret = this.store.deps.box.open(endpoint.secret, secretAad(endpoint.id));
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      return { kind: 'permanent', status: null, error: `${error.code}: ${error.message}`, durationMs: 0 };
    }
    return attemptDelivery(
      this.store.deps.io.fetch,
      {
        url: endpoint.url,
        body,
        secret,
        event: delivery.event,
        deliveryId: delivery.id,
        timeoutMs: this.store.cfg.timeoutMs,
        retryAfterCapMs: this.store.cfg.retryAfterCapMs,
        ...(this.store.cfg.signer !== undefined ? { signer: this.store.cfg.signer } : {}),
      },
      () => this.store.deps.io.now(),
    );
  }

  async finish(tenantId: string, delivery: DeliveryRow, attempt: number, changes: RecordChanges): Promise<Delivery | undefined> {
    return this.record(this.store.deps.db, tenantId, delivery, attempt, new Date(this.store.deps.io.now()), changes);
  }

  /**
   * Stores the outcome of attempt `attempt`. A compare-and-set on `attempt` and `status`: when
   * another worker recorded this attempt first, it changes nothing and returns undefined.
   */
  async record(tx: Db, tenantId: string, delivery: DeliveryRow, attempt: number, now: Date, changes: RecordChanges): Promise<Delivery | undefined> {
    const [row] = await this.store.deliveriesOf(tx, tenantId).update(
      { ...changes, attempt, lastAttemptAt: now },
      eq(deliveries.id, delivery.id),
      eq(deliveries.status, 'pending'),
      eq(deliveries.attempt, attempt - 1),
    );
    return row;
  }

  /** A delivered attempt clears the failure count and the `failing` mark. */
  async markHealthy(tx: Db, tenantId: string, endpointId: string): Promise<void> {
    await tx
      .update(endpoints)
      .set({ consecutiveFailures: 0, failing: false, failingSince: null })
      .where(and(tenantScope(tenantId).of(endpoints), eq(endpoints.id, endpointId), sql`(${endpoints.consecutiveFailures} <> 0 or ${endpoints.failing})`));
  }

  /**
   * Adds 1 to the failure count. When the count reaches `webhooks.failingAfter`, the endpoint gets
   * `failing` and the event `webhooks.endpoint_failing` goes to the outbox in the same transaction.
   */
  async markFailure(tx: Db, tenantId: string, endpointId: string): Promise<void> {
    const where = and(tenantScope(tenantId).of(endpoints), eq(endpoints.id, endpointId));
    const [counted] = await tx
      .update(endpoints)
      .set({ consecutiveFailures: sql`${endpoints.consecutiveFailures} + 1` })
      .where(where)
      .returning({ failures: endpoints.consecutiveFailures, failing: endpoints.failing });
    if (!counted || counted.failing || counted.failures < this.store.cfg.failingAfter) return;
    const [marked] = await tx
      .update(endpoints)
      .set({ failing: true, failingSince: new Date(this.store.deps.io.now()) })
      .where(and(where, eq(endpoints.failing, false)))
      .returning({ id: endpoints.id });
    if (!marked) return;
    const payload: EndpointFailingPayload = { endpointId, tenantId, consecutiveFailures: counted.failures };
    await writeOutbox(tx, { name: endpointFailing.name, payload, tenantId });
    this.store.deps.log?.warn('webhooks: endpoint marked failing', { endpointId, tenantId, consecutiveFailures: counted.failures });
  }
}

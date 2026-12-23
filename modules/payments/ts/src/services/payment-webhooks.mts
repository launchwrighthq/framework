// The webhook part of `PaymentService`: the checked webhook request, and the stored provider
// events of `payments_events` that job `payments.events.retry` applies again with a step backoff.
import { isDeepStrictEqual } from 'node:util';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { stepBackoffMs } from '@launchwrighthq/queue';
import { and, asc, eq, lte } from 'drizzle-orm';
import type { PaymentEvent } from '../drivers/payment/contract.mts';
import { type ProviderEventRow, providerEvents, reversals } from '../schema.mts';
import type { PaymentEvents } from './payment-events.mts';
import type { PaymentLookups } from './payment-lookups.mts';
import { DEFAULT_EVENTS, normalizeHeaders, unknownDriver } from './payment-rules.mts';
import type { ApplyOutcome, EventRetrySummary, StoredEventsConfig } from './payment-types.mts';
import { bodyDigest } from './signatures.mts';
import { eventFromJson, eventJson } from './stored-events.mts';

export class PaymentWebhooks {
  constructor(
    private readonly base: PaymentLookups,
    private readonly events: PaymentEvents,
  ) {}

  /**
   * One webhook request: the driver checks the raw body and the headers, then `apply` runs with
   * the event id, so a second delivery of the same event changes nothing.
   */
  async handleWebhook(name: string, raw: Uint8Array, headers: Headers | Record<string, string | string[] | undefined>): Promise<ApplyOutcome> {
    return (await this.accept(name, raw, headers)).outcome;
  }

  async response(name: string, raw: Uint8Array, headers: Headers): Promise<{ ok: true; outcome: string; eventId?: string }> {
    const { outcome, eventId } = await this.accept(name, raw, headers);
    if (this.base.deps.drivers.factoryName(name) !== 'payment-relay') return { ok: true, outcome };
    if (!eventId) {
      throw new LaunchwrightError('payments.not_settled', 'The callback still needs its payment.');
    }
    const status = outcome === 'duplicate' || outcome === 'already' ? 'duplicate' : outcome === 'ignored' ? 'ignored' : 'applied';
    return { ok: true, eventId, outcome: status };
  }

  private async accept(name: string, raw: Uint8Array, headers: Headers | Record<string, string | string[] | undefined>): Promise<{ outcome: ApplyOutcome; eventId?: string }> {
    const driver = this.base.driver(name);
    if (this.base.relays.has(name) || !driver.supports('webhooks')) throw unknownDriver(name);
    const event = await driver.verifyWebhook(raw, normalizeHeaders(headers));
    if (event === null) return { outcome: 'ignored' };
    if (this.base.deps.drivers.factoryName(name) === 'payment-relay' && !event.eventId) {
      throw new LaunchwrightError('payments.webhook.invalid', 'A relay callback needs a delivery identifier.');
    }
    await this.base.checkDirect(name);
    const eventId = event.eventId ?? `body:${bodyDigest(raw)}`;
    if (this.base.deps.drivers.factoryName(name) === 'payment-relay') {
      return { outcome: await this.receiveRelay(name, event, eventId), eventId };
    }
    if (!this.storedEvents().store || event.precheck) {
      return { outcome: await this.events.apply(name, event, { eventId }), eventId };
    }
    return { outcome: await this.receiveStored(name, event, eventId), eventId };
  }

  /** A callback commits its normalized evidence and payment effects together before acknowledgement. */
  private receiveRelay(name: string, event: PaymentEvent, eventId: string): Promise<ApplyOutcome> {
    return this.base.deps.db.transaction(async (tx) => {
      const evidence = eventJson(event);
      const [saved] = await tx.insert(providerEvents).values({ driver: name, eventId, event: evidence }).onConflictDoNothing().returning();
      if (!saved) {
        const [prior] = await tx.select().from(providerEvents).where(and(eq(providerEvents.driver, name), eq(providerEvents.eventId, eventId)));
        if (prior?.state !== 'processed' || !isDeepStrictEqual(prior.event, evidence)) {
          throw new LaunchwrightError('payments.reference.conflict', 'A relay delivery identifier refers to different evidence.');
        }
        return 'duplicate';
      }
      const outcome = await this.events.apply(name, event, { tx, eventId });
      if (!['settled', 'updated', 'refunded', 'disputed', 'already', 'duplicate', 'ignored'].includes(outcome)) {
        throw new LaunchwrightError('payments.not_settled', 'The callback still needs its payment.');
      }
      if (event.status && outcome === 'ignored') throw new LaunchwrightError('payments.reference.conflict', 'The payment cannot accept this delivery.');
      await tx.update(providerEvents).set({ state: 'processed', outcome, attempts: 1, processedAt: this.base.now() }).where(eq(providerEvents.id, saved.id));
      return outcome;
    });
  }

  /**
   * One pass of job `payments.events.retry`: each stored event in state `retry` whose time came is
   * applied again. An event that still waits for its payment gets the next backoff, and after
   * `events.maxAttempts` it is `unmatched` and logged as an error.
   */
  async retryEvents(now: Date = this.base.now()): Promise<EventRetrySummary> {
    const cfg = this.storedEvents();
    const summary: EventRetrySummary = { checked: 0, processed: 0, waiting: 0, unmatched: 0, failed: 0 };
    const due = await this.base.deps.db
      .select()
      .from(providerEvents)
      .where(and(eq(providerEvents.state, 'retry'), lte(providerEvents.nextAt, now)))
      .orderBy(asc(providerEvents.nextAt))
      .limit(cfg.batch);
    for (const row of due) {
      summary.checked += 1;
      const outcome = await this.processStored(row, now, { rethrow: false });
      if (outcome === 'stored') summary.waiting += 1;
      else if (outcome === 'unmatched') summary.unmatched += 1;
      else if (outcome === 'failed') summary.failed += 1;
      else summary.processed += 1;
    }
    return summary;
  }

  storedEvents(): StoredEventsConfig {
    return this.base.cfg.events ?? DEFAULT_EVENTS;
  }

  /** Stores a checked event once, then applies it. A second delivery of a processed event is `duplicate`. */
  async receiveStored(name: string, event: PaymentEvent, eventId: string): Promise<ApplyOutcome> {
    await this.base.deps.db.insert(providerEvents).values({ driver: name, eventId, event: eventJson(event) }).onConflictDoNothing();
    const [row] = await this.base.deps.db
      .select()
      .from(providerEvents)
      .where(and(eq(providerEvents.driver, name), eq(providerEvents.eventId, eventId)));
    if (!row) throw new LaunchwrightError('payments.event.insert', `The ${name} event ${eventId} was not stored.`, { context: { driver: name } });
    if (row.state === 'processed' || row.state === 'unmatched') return 'duplicate';
    const outcome = await this.processStored(row, this.base.now(), { rethrow: true });
    if (outcome === 'unmatched' || outcome === 'failed') return 'stored';
    return outcome;
  }

  /**
   * Applies one stored event. `payments.not_settled` leaves a tombstone for a refund or a dispute
   * and sets the next try. Another error counts an attempt; with `rethrow` (the webhook path) it
   * goes up, so the provider retries too.
   */
  async processStored(row: ProviderEventRow, now: Date, opts: { rethrow: boolean }): Promise<ApplyOutcome | 'unmatched' | 'failed'> {
    const cfg = this.storedEvents();
    const event = eventFromJson(row.event);
    const attempts = row.attempts + 1;
    try {
      if (!opts.rethrow) await this.base.checkDirect(row.driver);
      const outcome = await this.events.apply(row.driver, event, { eventId: row.eventId });
      await this.base.deps.db
        .update(providerEvents)
        .set({ state: 'processed', outcome, attempts, lastError: null, nextAt: null, processedAt: now })
        .where(eq(providerEvents.id, row.id));
      return outcome;
    } catch (error) {
      const waits = error instanceof LaunchwrightError && error.code === 'payments.not_settled';
      if (waits && (event.status === 'refunded' || event.status === 'disputed')) {
        const ref = event.chargeRef ?? event.providerRef;
        if (ref) {
          await this.base.deps.db
            .insert(reversals)
            .values({ driver: row.driver, ref, kind: event.status === 'refunded' ? 'refund' : 'dispute' })
            .onConflictDoNothing();
        }
      }
      const last = attempts >= cfg.maxAttempts;
      const state = !last ? 'retry' : waits ? 'unmatched' : 'failed';
      const delay = stepBackoffMs(attempts, cfg.backoffMs);
      await this.base.deps.db
        .update(providerEvents)
        .set({ state, attempts, lastError: messageOf(error).slice(0, 300), nextAt: last ? null : new Date(now.getTime() + delay) })
        .where(eq(providerEvents.id, row.id));
      if (last) {
        this.base.deps.log?.error('payments.event.unmatched', { driver: row.driver, eventId: row.eventId, attempts, code: error instanceof LaunchwrightError ? error.code : 'error' });
        return state as 'unmatched' | 'failed';
      }
      if (waits) return 'stored';
      if (opts.rethrow) throw error;
      this.base.deps.log?.warn('payments.event.failed', { driver: row.driver, eventId: row.eventId, attempts, error: messageOf(error) });
      return 'failed';
    }
  }
}

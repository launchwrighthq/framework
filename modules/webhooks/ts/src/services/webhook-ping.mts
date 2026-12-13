// The test send of `WebhookService`: one signed attempt now, outside the delivery queue.
import { uuidv7 } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { deliveries } from '../schema.mts';
import type { WebhookAttempts } from './webhook-attempts.mts';
import type { WebhookOutbox } from './webhook-outbox.mts';
import type { WebhookStore } from './webhook-store.mts';
import type { OutboundEvent } from './webhooks.mts';

/** The answer of a test send. `status` is null when no answer came. `ok` is true for a 2xx. */
export interface TestResult {
  status: number | null;
  ok: boolean;
  deliveryId: string;
}

/** Sends one event to one endpoint at once and gives the answer of the receiver. */
export class WebhookPing {
  constructor(
    private readonly store: WebhookStore,
    private readonly outbox: WebhookOutbox,
    private readonly attempts: WebhookAttempts,
  ) {}

  /**
   * Sends `event` to the endpoint once, now, also when the endpoint is off. No retry follows, the
   * failure count and the `disableOn` rules do not apply, and a payload resolver does not run.
   * With `record`, the attempt is a delivery row with its outcome, and it never gets a job.
   * Throws `webhooks.endpoint.not-found`, and `webhooks.event.duplicate` for a recorded event id
   * that the endpoint has.
   */
  async test(endpointId: string, event: OutboundEvent, opts: { record?: boolean } = {}): Promise<TestResult> {
    this.store.checkEventName(event.name);
    const endpoint = await this.store.requireEndpoint(event.tenantId, endpointId);
    const eventId = event.id ?? uuidv7();
    if (opts.record && event.id !== undefined) await this.refuseDuplicate(event.tenantId, endpointId, eventId);
    const id = uuidv7();
    const createdAt = new Date(this.store.deps.io.now());
    const body = this.outbox.renderBody(eventId, event.name, id, createdAt.toISOString(), event.payload);
    const outcome = await this.attempts.attempt(endpoint, { id, event: event.name }, body);
    const ok = outcome.kind === 'delivered';
    if (opts.record) {
      const now = new Date(this.store.deps.io.now());
      await this.store.deliveriesOf(this.store.deps.db, event.tenantId).insert({
        id,
        endpointId,
        eventId,
        event: event.name,
        body,
        attempt: 1,
        status: ok ? 'delivered' : 'failed',
        responseCode: outcome.status,
        durationMs: outcome.durationMs,
        error: outcome.kind === 'delivered' ? null : outcome.error,
        nextAttemptAt: null,
        lastAttemptAt: now,
        deliveredAt: ok ? now : null,
        createdAt,
      });
    }
    return { status: outcome.status, ok, deliveryId: id };
  }

  private async refuseDuplicate(tenantId: string, endpointId: string, eventId: string): Promise<void> {
    const found = await this.store.deliveriesOf(this.store.deps.db, tenantId).first(eq(deliveries.endpointId, endpointId), eq(deliveries.eventId, eventId));
    if (found === undefined) return;
    throw new LaunchwrightError('webhooks.event.duplicate', `Event ${eventId} was already queued for endpoint ${endpointId}.`, { context: { eventId, endpointId } });
  }
}

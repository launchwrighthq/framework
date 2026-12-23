// The queueing part of `WebhookService`: the delivery log, `send`, `publish`, `resend`, and the body
// and the job of each delivery.
import { type Db, tenantScope, uuidv7, withTx, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { eq } from 'drizzle-orm';
import { deliverJob } from '../jobs/deliver.job.mts';
import { deliveries, endpoints, type EndpointRow } from '../schema.mts';
import type { PayloadResolver } from './resolvers.mts';
import { matchesEvent, notFound, ownerIs, UUID, type WebhookStore } from './webhook-store.mts';
import type { Delivery, DeliveryFilter, EndpointOwner, OutboundEvent, Paged } from './webhooks.mts';

/** The body of one event, as each delivery of it stores or resolves it. */
export interface EventBody {
  eventId: string;
  name: string;
  createdAt: Date;
  /** The reference for the payload resolver of the event. Null without a resolver. */
  ref: unknown;
  /** The stored body of the delivery with this id. Null for an event with a payload resolver. */
  text(deliveryId: string): string | null;
}

/** The JSON text of `value`. Throws `webhooks.event.payload` when it has none. */
function jsonOf(name: string, value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch (cause) {
    throw new LaunchwrightError('webhooks.event.payload', `The payload of event "${name}" has no JSON form: ${messageOf(cause)}`, { cause, context: { event: name } });
  }
}

/** The fields of a payload for the root of the body. Null and undefined give none. */
function rootFields(name: string, payload: unknown): Record<string, unknown> {
  if (payload === null || payload === undefined) return {};
  const proto: unknown = typeof payload === 'object' ? Object.getPrototypeOf(payload) : undefined;
  if (typeof payload !== 'object' || Array.isArray(payload) || (proto !== Object.prototype && proto !== null)) {
    throw new LaunchwrightError('webhooks.event.payload', `The payload of event "${name}" must be a plain object: webhooks.signer.envelope.data is null, so its fields go to the root of the body.`, {
      context: { event: name },
    });
  }
  return { ...(payload as Record<string, unknown>) };
}

/** Queues the deliveries of events and keeps the delivery log. */
export class WebhookOutbox {
  constructor(private readonly store: WebhookStore) {}

  /** The delivery log of the tenant, newest first. */
  async listDeliveries(actor: Actor, filter: DeliveryFilter = {}): Promise<Delivery[]> {
    await this.store.authorize(actor, 'webhooks.read');
    const page = this.store.checkPage(filter, this.store.cfg.defaultLimit);
    const conditions = this.store.deliveryConditions(filter);
    if (conditions === undefined) return [];
    return this.store.selectDeliveries(actor.tenantId, conditions, page);
  }

  /**
   * One page of the delivery log of the tenant, newest first, and the count of every delivery
   * that matches `filter`. The paging rules of `listDeliveries` apply.
   */
  async pageDeliveries(actor: Actor, filter: DeliveryFilter = {}): Promise<Paged<Delivery>> {
    await this.store.authorize(actor, 'webhooks.read');
    const page = this.store.checkPage(filter, this.store.cfg.defaultLimit);
    const conditions = this.store.deliveryConditions(filter);
    if (conditions === undefined) return { rows: [], total: 0 };
    const [rows, total] = await Promise.all([
      this.store.selectDeliveries(actor.tenantId, conditions, page),
      this.store.deliveriesOf(this.store.deps.db, actor.tenantId).count(...conditions),
    ]);
    return { rows, total };
  }

  /**
   * Sends a delivered or failed delivery again, with the same id and body and a full set of
   * attempts. Throws `webhooks.resend.pending` while the delivery still has an attempt due, and
   * `webhooks.endpoint.inactive` when the endpoint is turned off.
   */
  async resend(actor: Actor, deliveryId: string, opts: WriteOptions = {}): Promise<Delivery> {
    if (opts.tx) return new WebhookOutbox(withTx(this.store, opts.tx, 'deps.db')).resend(actor, deliveryId);
    await this.store.authorize(actor, 'webhooks.write');
    const tenantId = actor.tenantId;
    const found = UUID.test(deliveryId) ? await this.store.deliveriesOf(this.store.deps.db, tenantId).first(eq(deliveries.id, deliveryId)) : undefined;
    if (!found) throw notFound('delivery', deliveryId, tenantId);
    if (found.status === 'pending') {
      throw new LaunchwrightError('webhooks.resend.pending', `Webhook delivery ${deliveryId} is pending. Wait for its last attempt.`, { context: { id: deliveryId } });
    }
    const endpoint = await this.store.requireEndpoint(tenantId, found.endpointId);
    if (!endpoint.active) {
      throw new LaunchwrightError('webhooks.endpoint.inactive', `Webhook endpoint ${endpoint.id} is turned off. Turn it on before a resend.`, {
        context: { id: endpoint.id, deliveryId },
      });
    }
    const now = new Date(this.store.deps.io.now());
    const due = this.store.firstAttemptAt(now);
    return this.store.deps.db.transaction(async (tx) => {
      const [row] = await this.store.deliveriesOf(tx, tenantId).update(
        { attempt: 0, status: 'pending', responseCode: null, durationMs: null, error: null, deliveredAt: null, nextAttemptAt: due },
        eq(deliveries.id, deliveryId),
        eq(deliveries.status, found.status),
      );
      if (!row) {
        throw new LaunchwrightError('webhooks.resend.conflict', `Webhook delivery ${deliveryId} changed while the resend ran.`, { context: { id: deliveryId } });
      }
      await this.enqueue(tx, tenantId, deliveryId, 1, due > now ? due : undefined);
      return row;
    });
  }

  /**
   * Queues one event for one endpoint, whatever its event filter. Returns the delivery id. Pass
   * `tx` to commit the delivery with the state change of the caller.
   * Throws `webhooks.endpoint.inactive` for an endpoint that is turned off.
   */
  async send(endpointId: string, event: OutboundEvent, opts: { tx?: Db } = {}): Promise<string> {
    this.store.checkEventName(event.name);
    const body = this.body(event.id ?? uuidv7(), event.name, event.payload);
    return this.store.within(opts.tx, async (tx) => {
      const endpoint = UUID.test(endpointId) ? await this.store.endpointsOf(tx, event.tenantId).first(eq(endpoints.id, endpointId)) : undefined;
      if (!endpoint) throw notFound('endpoint', endpointId, event.tenantId);
      if (!endpoint.active) {
        throw new LaunchwrightError('webhooks.endpoint.inactive', `Webhook endpoint ${endpointId} is turned off.`, { context: { id: endpointId } });
      }
      const [id] = await this.queueDeliveries(tx, event.tenantId, [endpoint], body);
      if (id === undefined) {
        throw new LaunchwrightError('webhooks.event.duplicate', `Event ${body.eventId} was already queued for endpoint ${endpointId}.`, {
          context: { eventId: body.eventId, endpointId },
        });
      }
      return id;
    });
  }

  /**
   * Queues an event for each active endpoint of the tenant whose filter takes it. Returns the
   * delivery ids. With `opts.id`, a second publish of the same id queues nothing for an endpoint
   * that has it. Pass `tx` to commit the deliveries with the state change of the caller.
   * With `opts.owner`, only the endpoints of that owner get the event. Without it, only the
   * endpoints without an owner get it, so one owner never sees the events of another.
   */
  async publish(eventName: string, payload: unknown, tenantId: string, opts: { id?: string; tx?: Db; owner?: EndpointOwner } = {}): Promise<string[]> {
    this.store.checkEventName(eventName);
    const body = this.body(opts.id ?? uuidv7(), eventName, payload);
    return this.store.within(opts.tx, async (tx) => {
      const active = await this.store.endpointsOf(tx, tenantId).select(eq(endpoints.active, true), ownerIs(opts.owner));
      const targets = active.filter((e) => matchesEvent(e.events, eventName));
      return this.queueDeliveries(tx, tenantId, targets, body);
    });
  }

  /** Inserts one delivery per endpoint and dispatches attempt 1 of each, in `tx`. Skips an endpoint that has the event id. */
  async queueDeliveries(tx: Db, tenantId: string, targets: EndpointRow[], body: EventBody): Promise<string[]> {
    if (targets.length === 0) return [];
    const now = new Date(this.store.deps.io.now());
    const due = this.store.firstAttemptAt(now);
    const rows = await tx
      .insert(deliveries)
      .values(
        targets.map((e) => {
          const id = uuidv7();
          return tenantScope(tenantId).stamp({
            id,
            endpointId: e.id,
            eventId: body.eventId,
            event: body.name,
            body: body.text(id),
            ref: body.ref,
            nextAttemptAt: due,
            createdAt: body.createdAt,
          });
        }),
      )
      .onConflictDoNothing({ target: [deliveries.endpointId, deliveries.eventId] })
      .returning({ id: deliveries.id });
    for (const row of rows) await this.enqueue(tx, tenantId, row.id, 1, due > now ? due : undefined);
    return rows.map((r) => r.id);
  }

  /** Dispatches attempt `attempt`. With a dedupe-capable driver, one `key` is queued once. */
  async enqueue(tx: Db, tenantId: string, deliveryId: string, attempt: number, runAt?: Date, key = `${deliveryId}:${attempt}`): Promise<void> {
    const driver = this.store.deps.queue.driver();
    const dedupe = driver.supports('dedupe') || driver.supports('exactlyOnceWindow');
    await this.store.deps.queue.dispatch(
      deliverJob,
      { deliveryId, attempt },
      { tx, tenantId, ...(runAt ? { runAt } : {}), ...(dedupe ? { dedupeKey: key } : {}) },
    );
  }

  /**
   * The exact body of every attempt. The default envelope is `{"id","type","created_at","data"}`;
   * `webhooks.signer.envelope` renames or drops each field, can add the delivery id, and can put
   * the payload fields at the root.
   */
  body(eventId: string, name: string, payload: unknown): EventBody {
    const createdAt = new Date(this.store.deps.io.now());
    if (this.store.resolvers.get(name) !== undefined) {
      const ref = payload ?? null;
      jsonOf(name, ref);
      return { eventId, name, createdAt, ref, text: () => null };
    }
    const render = (deliveryId: string): string => this.renderBody(eventId, name, deliveryId, createdAt.toISOString(), payload);
    const sample = render('');
    const delivery = this.store.cfg.signer?.envelope.delivery ?? null;
    return { eventId, name, createdAt, ref: null, text: delivery === null ? () => sample : render };
  }

  /**
   * The JSON body of one delivery. Throws `webhooks.event.payload` for a payload with no JSON
   * form, and, with a null `envelope.data`, for a payload that is not a plain object.
   */
  renderBody(eventId: string, name: string, deliveryId: string, createdAt: string, payload: unknown): string {
    const env = this.store.cfg.signer?.envelope ?? { id: 'id', type: 'type', delivery: null, createdAt: 'created_at', data: 'data' };
    const out: Record<string, unknown> = env.data === null ? rootFields(name, payload) : {};
    if (env.id !== null) out[env.id] = eventId;
    if (env.type !== null) out[env.type] = name;
    if (env.delivery !== null) out[env.delivery] = deliveryId;
    if (env.createdAt !== null) out[env.createdAt] = createdAt;
    if (env.data !== null) out[env.data] = payload ?? null;
    return jsonOf(name, out);
  }

  /**
   * Registers the payload resolver of `event`. A delivery of that event then stores `payload` of
   * `publish` or `send` as its reference and no body, and each attempt builds the body with the
   * resolver. Register it at boot on every replica. Throws `webhooks.resolver.duplicate`.
   */
  resolver(event: string, resolve: PayloadResolver): void {
    this.store.checkEventName(event);
    this.store.resolvers.register(event, resolve);
  }
}

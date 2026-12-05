// Outbound webhooks: endpoints, fan-out, signed delivery, retry and the delivery log.
import { type Db, pageWindow, scopedQuery, type ScopedQuery, tenantScope, uuidv7 } from '@launchwrighthq/db';
import type { LookupFn, SafeFetch } from '@launchwrighthq/http';
import { LaunchwrightError, type Logger, messageOf, z } from '@launchwrighthq/kernel';
import { backoffMs, type QueueManager, writeOutbox } from '@launchwrighthq/queue';
import type { Actor, RbacService } from '@launchwrighthq/rbac';
import type { SealedBox } from '@launchwrighthq/secrets';
import { and, desc, eq, isNull, lt, sql, type SQL } from 'drizzle-orm';
import type { WebhooksConfig } from '../config.mts';
import { endpointFailing, type EndpointFailingPayload } from '../events.mts';
import { deliverJob } from '../jobs/deliver.job.mts';
import { DELIVERY_STATUSES, deliveries, type DeliveryRow, type DeliveryStatus, endpoints, type EndpointRow } from '../schema.mts';
import { type AttemptOutcome, attemptDelivery } from './attempt.mts';
import { type PayloadResolver, PayloadResolvers } from './resolvers.mts';
import { generateSecret } from './signature.mts';
import { bareHost, checkEndpointUrl, endpointUrlShape } from './url.mts';

/** The outside world of the service. The provider binds it under `WEBHOOKS_IO`. */
export interface WebhookIo {
  /** The `safeFetch` of `@launchwrighthq/http`, or a test double of it. */
  fetch: SafeFetch;
  /** The DNS lookup of the URL check at create and update. */
  lookup: LookupFn;
  /** The current time in milliseconds. */
  now(): number;
  /** A number from 0 to 1, for the backoff jitter. */
  random(): number;
}

/** The services that the webhook service uses. The provider passes getters, so each one resolves on first use. */
export interface WebhookDeps {
  readonly db: Db;
  readonly queue: QueueManager;
  readonly box: SealedBox;
  readonly rbac: RbacService;
  readonly io: WebhookIo;
  readonly log?: Logger | undefined;
}

/** An endpoint as the API gives it. The sealed secret never leaves the service. */
export type Endpoint = Omit<EndpointRow, 'secret'>;
export type Delivery = DeliveryRow;

/**
 * The owner of an endpoint inside its tenant, for example `{ kind: 'account', id }`. An owned
 * endpoint gets only the events that `publish` sends with the same owner.
 */
export interface EndpointOwner {
  kind: string;
  id: string;
}

export interface EndpointInput {
  url: string;
  /** Event names, `<prefix>.*` patterns, or `*`. At least one. */
  events: string[];
  description?: string | null | undefined;
  active?: boolean | undefined;
  /** Set at create only. Absent: the endpoint belongs to the tenant. */
  owner?: EndpointOwner | undefined;
}

/** An event for `send`. `id` is the `id` field of the body; a new UUID v7 when absent. */
export interface OutboundEvent {
  name: string;
  payload: unknown;
  tenantId: string;
  id?: string | undefined;
}

/** A page of a list: at most `limit` rows (1 to 200, default 50) after `offset` rows. */
export interface PageInput {
  limit?: number | undefined;
  offset?: number | undefined;
}

/** One page of rows and the count of every matching row. */
export interface Paged<T> {
  rows: T[];
  total: number;
}

export interface DeliveryFilter extends PageInput {
  endpointId?: string | undefined;
  status?: DeliveryStatus | undefined;
}

/** An event name: dotted snake case, for example `order.paid`. */
export const EVENT_NAME = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;
/** An entry of an endpoint's event filter: an event name, `<prefix>.*`, or `*`. */
export const EVENT_PATTERN = /^(\*|[a-z][a-z0-9_]*(\.[a-z0-9_]+)*(\.\*)?)$/;

const DEFAULT_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OWNER_PART = /^[A-Za-z0-9_.:-]{1,128}$/;

const endpointInput = z.object({
  url: z.string().min(1),
  events: z.array(z.string().regex(EVENT_PATTERN)).min(1).max(100),
  description: z.string().max(500).nullable().optional(),
  active: z.boolean().optional(),
  owner: z.object({ kind: z.string().regex(OWNER_PART), id: z.string().regex(OWNER_PART) }).optional(),
});

/** The owner condition of an endpoint query: that owner, or no owner when `owner` is absent. */
function ownerIs(owner: EndpointOwner | undefined): SQL {
  if (owner === undefined) return and(isNull(endpoints.ownerKind), isNull(endpoints.ownerId)) as SQL;
  return and(eq(endpoints.ownerKind, owner.kind), eq(endpoints.ownerId, owner.id)) as SQL;
}

/** True when the event filter of an endpoint takes `event`. */
export function matchesEvent(patterns: readonly string[], event: string): boolean {
  return patterns.some((p) => p === '*' || p === event || (p.endsWith('.*') && event.startsWith(p.slice(0, -1))));
}

/** The AAD of an endpoint's sealed secret: the secret opens only in its own row. */
export function secretAad(endpointId: string): string {
  return `webhooks.endpoints.secret:${endpointId}`;
}

function publicEndpoint(row: EndpointRow): Endpoint {
  const rest: Partial<EndpointRow> = { ...row };
  delete rest.secret;
  return rest as Endpoint;
}

function notFound(kind: 'endpoint' | 'delivery', id: string, tenantId: string): LaunchwrightError {
  return new LaunchwrightError(`webhooks.${kind}.not-found`, `Webhook ${kind} ${id} does not exist in this tenant.`, { context: { id, tenantId } });
}

/** The webhook service on a `Db`. `webhooksProvider` binds it under `WEBHOOKS`. */
export class WebhookService {
  private readonly resolvers = new PayloadResolvers();

  constructor(
    protected readonly deps: WebhookDeps,
    protected readonly cfg: WebhooksConfig,
  ) {}

  // Endpoints. Each call needs `webhooks.read` or `webhooks.write` in `actor.tenantId`.

  /** Adds an endpoint. Returns it with its new signing secret. The secret is shown once; the table keeps it sealed. */
  async createEndpoint(actor: Actor, input: EndpointInput): Promise<{ endpoint: Endpoint; secret: string }> {
    await this.authorize(actor, 'webhooks.write');
    const parsed = this.parseInput(input);
    const url = await this.checkUrl(parsed.url);
    const id = uuidv7();
    const secret = generateSecret();
    const [row] = await this.endpointsOf(this.deps.db, actor.tenantId).insert({
      id,
      url: url.href,
      events: [...new Set(parsed.events)],
      description: parsed.description ?? null,
      active: parsed.active ?? true,
      secret: this.deps.box.seal(secret, secretAad(id)),
      createdBy: actor.userId,
      ownerKind: parsed.owner?.kind ?? null,
      ownerId: parsed.owner?.id ?? null,
    });
    if (!row) throw new LaunchwrightError('webhooks.endpoint.insert', 'The insert of a webhook endpoint returned no row.');
    return { endpoint: publicEndpoint(row), secret };
  }

  /** Changes the URL, the event filter, the description or `active`. A new URL passes the URL check again. */
  async updateEndpoint(actor: Actor, id: string, patch: Partial<EndpointInput>): Promise<Endpoint> {
    await this.authorize(actor, 'webhooks.write');
    const current = await this.requireEndpoint(actor.tenantId, id);
    const parsed = this.parseInput({ url: current.url, events: current.events, ...patch });
    const changes: Partial<EndpointRow> = {};
    if (patch.url !== undefined) changes.url = (await this.checkUrl(parsed.url)).href;
    if (patch.events !== undefined) changes.events = [...new Set(parsed.events)];
    if (patch.description !== undefined) changes.description = parsed.description ?? null;
    if (patch.active !== undefined) changes.active = parsed.active ?? true;
    // Turning an endpoint on again clears the mark of the service.
    if (changes.active === true) Object.assign(changes, { disabledAt: null, disabledReason: null });
    if (Object.keys(changes).length === 0) return publicEndpoint(current);
    const [row] = await this.endpointsOf(this.deps.db, actor.tenantId).update(changes, eq(endpoints.id, id));
    if (!row) throw notFound('endpoint', id, actor.tenantId);
    return publicEndpoint(row);
  }

  /** Removes an endpoint and its delivery log. A scheduled attempt then finds no delivery and stops. */
  async deleteEndpoint(actor: Actor, id: string): Promise<void> {
    await this.authorize(actor, 'webhooks.write');
    const rows = UUID.test(id) ? await this.endpointsOf(this.deps.db, actor.tenantId).delete(eq(endpoints.id, id)) : [];
    if (rows.length === 0) throw notFound('endpoint', id, actor.tenantId);
  }

  /** Replaces the signing secret and returns the new one. The old secret stops working at once. */
  async rotateSecret(actor: Actor, id: string): Promise<string> {
    await this.authorize(actor, 'webhooks.write');
    await this.requireEndpoint(actor.tenantId, id);
    const secret = generateSecret();
    await this.endpointsOf(this.deps.db, actor.tenantId).update({ secret: this.deps.box.seal(secret, secretAad(id)) }, eq(endpoints.id, id));
    return secret;
  }

  /** The endpoints of the tenant, newest first. `opts.owner` narrows to the endpoints of one owner. */
  async listEndpoints(actor: Actor, opts: { owner?: EndpointOwner } = {}): Promise<Endpoint[]> {
    await this.authorize(actor, 'webhooks.read');
    const rows = await this.deps.db
      .select()
      .from(endpoints)
      .where(this.endpointsOf(this.deps.db, actor.tenantId).where(...(opts.owner === undefined ? [] : [ownerIs(opts.owner)])))
      .orderBy(desc(endpoints.createdAt), desc(endpoints.id));
    return rows.map(publicEndpoint);
  }

  async getEndpoint(actor: Actor, id: string): Promise<Endpoint | undefined> {
    await this.authorize(actor, 'webhooks.read');
    const row = await this.findEndpoint(actor.tenantId, id);
    return row ? publicEndpoint(row) : undefined;
  }

  /** The delivery log of the tenant, newest first. */
  async listDeliveries(actor: Actor, filter: DeliveryFilter = {}): Promise<Delivery[]> {
    await this.authorize(actor, 'webhooks.read');
    const page = this.checkPage(filter, DEFAULT_LIMIT);
    const conditions = this.deliveryConditions(filter);
    if (conditions === undefined) return [];
    return this.selectDeliveries(actor.tenantId, conditions, page);
  }

  /**
   * One page of the endpoints of the tenant, newest first, and the count of every endpoint.
   * `limit` is 1 to 200 (default 50); `offset` is 0 or more.
   */
  async pageEndpoints(actor: Actor, page: PageInput = {}): Promise<Paged<Endpoint>> {
    await this.authorize(actor, 'webhooks.read');
    const { limit, offset } = this.checkPage(page, DEFAULT_LIMIT);
    const scoped = this.endpointsOf(this.deps.db, actor.tenantId);
    const [rows, total] = await Promise.all([
      this.deps.db.select().from(endpoints).where(scoped.where()).orderBy(desc(endpoints.createdAt), desc(endpoints.id)).limit(limit).offset(offset),
      scoped.count(),
    ]);
    return { rows: rows.map(publicEndpoint), total };
  }

  /**
   * One page of the delivery log of the tenant, newest first, and the count of every delivery
   * that matches `filter`. The paging rules of `listDeliveries` apply.
   */
  async pageDeliveries(actor: Actor, filter: DeliveryFilter = {}): Promise<Paged<Delivery>> {
    await this.authorize(actor, 'webhooks.read');
    const page = this.checkPage(filter, DEFAULT_LIMIT);
    const conditions = this.deliveryConditions(filter);
    if (conditions === undefined) return { rows: [], total: 0 };
    const [rows, total] = await Promise.all([
      this.selectDeliveries(actor.tenantId, conditions, page),
      this.deliveriesOf(this.deps.db, actor.tenantId).count(...conditions),
    ]);
    return { rows, total };
  }

  /**
   * Sends a delivered or failed delivery again, with the same id and body and a full set of
   * attempts. Throws `webhooks.resend.pending` while the delivery still has an attempt due, and
   * `webhooks.endpoint.inactive` when the endpoint is turned off.
   */
  async resend(actor: Actor, deliveryId: string): Promise<Delivery> {
    await this.authorize(actor, 'webhooks.write');
    const tenantId = actor.tenantId;
    const found = UUID.test(deliveryId) ? await this.deliveriesOf(this.deps.db, tenantId).first(eq(deliveries.id, deliveryId)) : undefined;
    if (!found) throw notFound('delivery', deliveryId, tenantId);
    if (found.status === 'pending') {
      throw new LaunchwrightError('webhooks.resend.pending', `Webhook delivery ${deliveryId} is pending. Wait for its last attempt.`, { context: { id: deliveryId } });
    }
    const endpoint = await this.requireEndpoint(tenantId, found.endpointId);
    if (!endpoint.active) {
      throw new LaunchwrightError('webhooks.endpoint.inactive', `Webhook endpoint ${endpoint.id} is turned off. Turn it on before a resend.`, {
        context: { id: endpoint.id, deliveryId },
      });
    }
    return this.deps.db.transaction(async (tx) => {
      const [row] = await this.deliveriesOf(tx, tenantId).update(
        { attempt: 0, status: 'pending', responseCode: null, durationMs: null, error: null, deliveredAt: null, nextAttemptAt: new Date(this.deps.io.now()) },
        eq(deliveries.id, deliveryId),
        eq(deliveries.status, found.status),
      );
      if (!row) {
        throw new LaunchwrightError('webhooks.resend.conflict', `Webhook delivery ${deliveryId} changed while the resend ran.`, { context: { id: deliveryId } });
      }
      await this.enqueue(tx, tenantId, deliveryId, 1);
      return row;
    });
  }

  // Sending. These calls have no actor: the code of the project calls them.

  /**
   * Queues one event for one endpoint, whatever its event filter. Returns the delivery id. Pass
   * `tx` to commit the delivery with the state change of the caller.
   * Throws `webhooks.endpoint.inactive` for an endpoint that is turned off.
   */
  async send(endpointId: string, event: OutboundEvent, opts: { tx?: Db } = {}): Promise<string> {
    this.checkEventName(event.name);
    const body = this.body(event.id ?? uuidv7(), event.name, event.payload);
    return this.within(opts.tx, async (tx) => {
      const endpoint = UUID.test(endpointId) ? await this.endpointsOf(tx, event.tenantId).first(eq(endpoints.id, endpointId)) : undefined;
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
    this.checkEventName(eventName);
    const body = this.body(opts.id ?? uuidv7(), eventName, payload);
    return this.within(opts.tx, async (tx) => {
      const active = await this.endpointsOf(tx, tenantId).select(eq(endpoints.active, true), ownerIs(opts.owner));
      const targets = active.filter((e) => matchesEvent(e.events, eventName));
      return this.queueDeliveries(tx, tenantId, targets, body);
    });
  }

  /**
   * Runs attempt `attempt` of a delivery: the body of the `webhooks.deliver` job. It does nothing
   * when the delivery is gone, is not pending, or already ran this attempt. It records the outcome
   * and schedules the next attempt in one transaction. Returns the delivery after the attempt.
   */
  async deliver(tenantId: string, deliveryId: string, attempt: number): Promise<Delivery | undefined> {
    const delivery = await this.deliveriesOf(this.deps.db, tenantId).first(eq(deliveries.id, deliveryId));
    if (!delivery || delivery.status !== 'pending' || delivery.attempt !== attempt - 1) return undefined;
    const endpoint = await this.endpointsOf(this.deps.db, tenantId).first(eq(endpoints.id, delivery.endpointId));
    if (!endpoint) return undefined;
    const ended = (error: string) => this.finish(tenantId, delivery, attempt, { status: 'failed', responseCode: null, durationMs: null, error, nextAttemptAt: null });
    if (!endpoint.active) return ended('webhooks.endpoint.inactive: the endpoint is turned off');
    const body = await this.bodyOf(tenantId, delivery);
    // The source of a resolved payload is gone: the delivery ends, and the endpoint is not at fault.
    if (body === null) return ended('webhooks.source.gone: the resolver found no source');
    const outcome = await this.attempt(endpoint, delivery, body);
    const now = new Date(this.deps.io.now());
    if (outcome.kind === 'delivered') {
      const row = await this.deps.db.transaction(async (tx) => {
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
    this.deps.log?.warn('webhooks: delivery attempt failed', {
      deliveryId,
      endpointId: endpoint.id,
      host: safeHost(endpoint.url),
      attempt,
      status: outcome.status,
      outcome: outcome.kind,
    });
    const gone = outcome.status !== null && this.cfg.disableOn.includes(outcome.status);
    const retry = !gone && outcome.kind === 'retry' && attempt < this.cfg.maxAttempts;
    const nextAt = retry ? new Date(now.getTime() + (outcome.retryAfterMs ?? backoffMs(attempt, this.cfg.backoff, () => this.deps.io.random()))) : null;
    return this.deps.db.transaction(async (tx) => {
      const row = await this.record(tx, tenantId, delivery, attempt, now, {
        status: retry ? 'pending' : 'failed',
        responseCode: outcome.status,
        durationMs: outcome.durationMs,
        error: outcome.error,
        nextAttemptAt: nextAt,
      });
      if (!row) return undefined;
      if (nextAt !== null) await this.enqueue(tx, tenantId, deliveryId, attempt + 1, nextAt);
      await this.markFailure(tx, tenantId, endpoint.id);
      if (gone) await this.disable(tx, tenantId, endpoint.id, `status_${outcome.status}`);
      else if (nextAt === null && this.cfg.autoDisable) await this.disable(tx, tenantId, endpoint.id, 'failures');
      return row;
    });
  }

  /**
   * Deletes the delivered rows of every tenant whose `delivered_at` is older than
   * `webhooks.retentionDays`. The job `webhooks.prune` calls it. Returns the count.
   */
  async prune(): Promise<number> {
    const before = new Date(this.deps.io.now() - this.cfg.retentionDays * 86_400_000);
    const gone = await this.deps.db
      .delete(deliveries)
      .where(and(eq(deliveries.status, 'delivered'), lt(deliveries.deliveredAt, before)))
      .returning({ id: deliveries.id });
    return gone.length;
  }

  /** Turns an endpoint off with a reason: `status_<code>` (`disableOn`) or `failures` (`autoDisable`). */
  protected async disable(tx: Db, tenantId: string, endpointId: string, reason: string): Promise<void> {
    const [row] = await this.endpointsOf(tx, tenantId).update(
      { active: false, disabledAt: new Date(this.deps.io.now()), disabledReason: reason },
      eq(endpoints.id, endpointId),
      eq(endpoints.active, true),
    );
    if (row) this.deps.log?.warn('webhooks: endpoint turned off', { endpointId, tenantId, reason });
  }

  /**
   * The body of this attempt: the stored body, or the body that the resolver of the event builds
   * now. Null when the resolver finds no source. A resolver that throws fails the job, and the
   * queue runs the job again.
   */
  protected async bodyOf(tenantId: string, delivery: DeliveryRow): Promise<string | null> {
    if (delivery.body !== null) return delivery.body;
    const resolve = this.resolvers.get(delivery.event);
    if (resolve === undefined) {
      throw new LaunchwrightError('webhooks.resolver.missing', `Webhook delivery ${delivery.id} of event "${delivery.event}" has no stored body, and the event has no resolver.`, {
        context: { deliveryId: delivery.id, event: delivery.event },
      });
    }
    const data = await resolve(delivery.ref, { tenantId, deliveryId: delivery.id, event: delivery.event });
    if (data === null || data === undefined) return null;
    return this.renderBody(delivery.eventId, delivery.event, delivery.id, delivery.createdAt.toISOString(), data);
  }

  /** The HTTP attempt with `body`. */
  protected async attempt(endpoint: EndpointRow, delivery: DeliveryRow, body: string): Promise<AttemptOutcome> {
    let secret: string;
    try {
      endpointUrlShape(endpoint.url, this.cfg.allowHttp);
      secret = this.deps.box.open(endpoint.secret, secretAad(endpoint.id));
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      return { kind: 'permanent', status: null, error: `${error.code}: ${error.message}`, durationMs: 0 };
    }
    return attemptDelivery(
      this.deps.io.fetch,
      {
        url: endpoint.url,
        body,
        secret,
        event: delivery.event,
        deliveryId: delivery.id,
        timeoutMs: this.cfg.timeoutMs,
        ...(this.cfg.signer !== undefined ? { signer: this.cfg.signer } : {}),
      },
      () => this.deps.io.now(),
    );
  }

  private async finish(tenantId: string, delivery: DeliveryRow, attempt: number, changes: RecordChanges): Promise<Delivery | undefined> {
    return this.record(this.deps.db, tenantId, delivery, attempt, new Date(this.deps.io.now()), changes);
  }

  /**
   * Stores the outcome of attempt `attempt`. A compare-and-set on `attempt` and `status`: when
   * another worker recorded this attempt first, it changes nothing and returns undefined.
   */
  protected async record(tx: Db, tenantId: string, delivery: DeliveryRow, attempt: number, now: Date, changes: RecordChanges): Promise<Delivery | undefined> {
    const [row] = await this.deliveriesOf(tx, tenantId).update(
      { ...changes, attempt, lastAttemptAt: now },
      eq(deliveries.id, delivery.id),
      eq(deliveries.status, 'pending'),
      eq(deliveries.attempt, attempt - 1),
    );
    return row;
  }

  /** A delivered attempt clears the failure count and the `failing` mark. */
  protected async markHealthy(tx: Db, tenantId: string, endpointId: string): Promise<void> {
    await tx
      .update(endpoints)
      .set({ consecutiveFailures: 0, failing: false, failingSince: null })
      .where(and(tenantScope(tenantId).of(endpoints), eq(endpoints.id, endpointId), sql`(${endpoints.consecutiveFailures} <> 0 or ${endpoints.failing})`));
  }

  /**
   * Adds 1 to the failure count. When the count reaches `webhooks.failingAfter`, the endpoint gets
   * `failing` and the event `webhooks.endpoint_failing` goes to the outbox in the same transaction.
   */
  protected async markFailure(tx: Db, tenantId: string, endpointId: string): Promise<void> {
    const where = and(tenantScope(tenantId).of(endpoints), eq(endpoints.id, endpointId));
    const [counted] = await tx
      .update(endpoints)
      .set({ consecutiveFailures: sql`${endpoints.consecutiveFailures} + 1` })
      .where(where)
      .returning({ failures: endpoints.consecutiveFailures, failing: endpoints.failing });
    if (!counted || counted.failing || counted.failures < this.cfg.failingAfter) return;
    const [marked] = await tx
      .update(endpoints)
      .set({ failing: true, failingSince: new Date(this.deps.io.now()) })
      .where(and(where, eq(endpoints.failing, false)))
      .returning({ id: endpoints.id });
    if (!marked) return;
    const payload: EndpointFailingPayload = { endpointId, tenantId, consecutiveFailures: counted.failures };
    await writeOutbox(tx, { name: endpointFailing.name, payload, tenantId });
    this.deps.log?.warn('webhooks: endpoint marked failing', { endpointId, tenantId, consecutiveFailures: counted.failures });
  }

  /** Inserts one delivery per endpoint and dispatches attempt 1 of each, in `tx`. Skips an endpoint that has the event id. */
  protected async queueDeliveries(tx: Db, tenantId: string, targets: EndpointRow[], body: EventBody): Promise<string[]> {
    if (targets.length === 0) return [];
    const now = new Date(this.deps.io.now());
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
            nextAttemptAt: now,
            createdAt: body.createdAt,
          });
        }),
      )
      .onConflictDoNothing({ target: [deliveries.endpointId, deliveries.eventId] })
      .returning({ id: deliveries.id });
    for (const row of rows) await this.enqueue(tx, tenantId, row.id, 1);
    return rows.map((r) => r.id);
  }

  /** Dispatches attempt `attempt`. With a dedupe-capable driver, one attempt of one delivery is queued once. */
  protected async enqueue(tx: Db, tenantId: string, deliveryId: string, attempt: number, runAt?: Date): Promise<void> {
    const driver = this.deps.queue.driver();
    const dedupe = driver.supports('dedupe') || driver.supports('exactlyOnceWindow');
    await this.deps.queue.dispatch(
      deliverJob,
      { deliveryId, attempt },
      { tx, tenantId, ...(runAt ? { runAt } : {}), ...(dedupe ? { dedupeKey: `${deliveryId}:${attempt}` } : {}) },
    );
  }

  /**
   * The exact body of every attempt. The default envelope is `{"id","type","created_at","data"}`;
   * `webhooks.signer.envelope` renames or drops each field and can add the delivery id.
   */
  protected body(eventId: string, name: string, payload: unknown): EventBody {
    const createdAt = new Date(this.deps.io.now());
    if (this.resolvers.get(name) !== undefined) {
      const ref = payload ?? null;
      this.renderBody(eventId, name, '', '', ref);
      return { eventId, name, createdAt, ref, text: () => null };
    }
    const render = (deliveryId: string): string => this.renderBody(eventId, name, deliveryId, createdAt.toISOString(), payload);
    const sample = render('');
    const delivery = this.cfg.signer?.envelope.delivery ?? null;
    return { eventId, name, createdAt, ref: null, text: delivery === null ? () => sample : render };
  }

  /** The JSON body of one delivery. Throws `webhooks.event.payload` for a payload with no JSON form. */
  protected renderBody(eventId: string, name: string, deliveryId: string, createdAt: string, payload: unknown): string {
    const env = this.cfg.signer?.envelope ?? { id: 'id', type: 'type', delivery: null, createdAt: 'created_at', data: 'data' };
    const out: Record<string, unknown> = {};
    if (env.id !== null) out[env.id] = eventId;
    out[env.type] = name;
    if (env.delivery !== null) out[env.delivery] = deliveryId;
    if (env.createdAt !== null) out[env.createdAt] = createdAt;
    out[env.data] = payload ?? null;
    try {
      return JSON.stringify(out);
    } catch (cause) {
      throw new LaunchwrightError('webhooks.event.payload', `The payload of event "${name}" has no JSON form: ${messageOf(cause)}`, { cause, context: { event: name } });
    }
  }

  /**
   * Registers the payload resolver of `event`. A delivery of that event then stores `payload` of
   * `publish` or `send` as its reference and no body, and each attempt builds the body with the
   * resolver. Register it at boot on every replica. Throws `webhooks.resolver.duplicate`.
   */
  resolver(event: string, resolve: PayloadResolver): void {
    this.checkEventName(event);
    this.resolvers.register(event, resolve);
  }

  protected checkEventName(name: string): void {
    if (!EVENT_NAME.test(name)) {
      throw new LaunchwrightError('webhooks.event.name', `Event name "${name}" is invalid. Use dotted snake case, for example order.paid.`, { context: { event: name } });
    }
  }

  protected parseInput(input: Partial<EndpointInput>): z.infer<typeof endpointInput> {
    const parsed = endpointInput.safeParse(input);
    if (!parsed.success) {
      throw new LaunchwrightError('webhooks.endpoint.invalid', `The webhook endpoint input is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, {
        cause: parsed.error,
        context: { issues: parsed.error.issues.map((i) => i.path.join('.')) },
      });
    }
    return parsed.data;
  }

  protected checkUrl(raw: string): Promise<URL> {
    return checkEndpointUrl(raw, { allowHttp: this.cfg.allowHttp, lookup: this.deps.io.lookup });
  }

  /** Checks `limit` and `offset` of a page. Throws `db.page.invalid` (the limit) or `webhooks.list.offset`. */
  protected checkPage(page: PageInput, defaultLimit: number): { limit: number; offset: number } {
    const { limit } = pageWindow({ pageSize: page.limit }, { size: defaultLimit });
    const offset = page.offset ?? 0;
    if (!Number.isInteger(offset) || offset < 0) {
      throw new LaunchwrightError('webhooks.list.offset', 'The page offset must be an integer of 0 or more.', { context: { offset } });
    }
    return { limit, offset };
  }

  /** The conditions of a delivery filter, or undefined when no delivery can match it. Throws `webhooks.list.status`. */
  protected deliveryConditions(filter: DeliveryFilter): SQL[] | undefined {
    if (filter.status !== undefined && !DELIVERY_STATUSES.includes(filter.status)) {
      throw new LaunchwrightError('webhooks.list.status', `A delivery status is one of ${DELIVERY_STATUSES.join(', ')}.`, { context: { status: filter.status } });
    }
    if (filter.endpointId !== undefined && !UUID.test(filter.endpointId)) return undefined;
    const conditions: SQL[] = [];
    if (filter.endpointId !== undefined) conditions.push(eq(deliveries.endpointId, filter.endpointId));
    if (filter.status !== undefined) conditions.push(eq(deliveries.status, filter.status));
    return conditions;
  }

  protected selectDeliveries(tenantId: string, conditions: SQL[], page: { limit: number; offset: number }): Promise<Delivery[]> {
    return this.deps.db
      .select()
      .from(deliveries)
      .where(this.deliveriesOf(this.deps.db, tenantId).where(...conditions))
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(page.limit)
      .offset(page.offset);
  }

  protected async authorize(actor: Actor, permission: 'webhooks.read' | 'webhooks.write'): Promise<void> {
    if (await this.deps.rbac.can(actor, permission, actor.tenantId)) return;
    throw new LaunchwrightError('webhooks.forbidden', `This call needs permission "${permission}".`, { context: { userId: actor.userId, permission } });
  }

  protected async findEndpoint(tenantId: string, id: string): Promise<EndpointRow | undefined> {
    if (!UUID.test(id)) return undefined;
    return this.endpointsOf(this.deps.db, tenantId).first(eq(endpoints.id, id));
  }

  protected async requireEndpoint(tenantId: string, id: string): Promise<EndpointRow> {
    const row = await this.findEndpoint(tenantId, id);
    if (!row) throw notFound('endpoint', id, tenantId);
    return row;
  }

  /** Runs `fn` in the caller's transaction, or in a new one. */
  protected within<T>(tx: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
    return tx ? fn(tx) : this.deps.db.transaction(fn);
  }

  protected endpointsOf(db: Db, tenantId: string): ScopedQuery<typeof endpoints> {
    return scopedQuery(db, endpoints, tenantScope(tenantId));
  }

  protected deliveriesOf(db: Db, tenantId: string): ScopedQuery<typeof deliveries> {
    return scopedQuery(db, deliveries, tenantScope(tenantId));
  }
}

interface EventBody {
  eventId: string;
  name: string;
  createdAt: Date;
  /** The reference for the payload resolver of the event. Null without a resolver. */
  ref: unknown;
  /** The stored body of the delivery with this id. Null for an event with a payload resolver. */
  text(deliveryId: string): string | null;
}

type RecordChanges = Pick<DeliveryRow, 'status' | 'responseCode' | 'durationMs' | 'error' | 'nextAttemptAt'> & { deliveredAt?: Date | null };

function safeHost(url: string): string {
  return URL.canParse(url) ? bareHost(new URL(url)) : '(unparseable)';
}

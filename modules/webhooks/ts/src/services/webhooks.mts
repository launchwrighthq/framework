// Outbound webhooks: endpoints, fan-out, signed delivery, retry and the delivery log.
import type { Db, Paged, WriteOptions } from '@launchwrighthq/db';
import type { LookupFn, SafeFetch } from '@launchwrighthq/http';
import { type EventBus, LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import type { QueueManager } from '@launchwrighthq/queue';
import type { Actor, RbacService } from '@launchwrighthq/rbac';
import type { SealedBox } from '@launchwrighthq/secrets';
import type { WebhooksConfig } from '../config.mts';
import type { DeliveryRow, DeliveryStatus, EndpointRow } from '../schema.mts';
import type { PayloadResolver, ResolveContext } from './resolvers.mts';
import { WebhookAttempts } from './webhook-attempts.mts';
import { WebhookEndpoints } from './webhook-endpoints.mts';
import { WebhookOutbox } from './webhook-outbox.mts';
import { type TestResult, WebhookPing } from './webhook-ping.mts';
import { WebhookStore } from './webhook-store.mts';

export { EVENT_NAME, EVENT_PATTERN, matchesEvent, secretAad } from './webhook-store.mts';
export type { TestResult } from './webhook-ping.mts';

/**
 * Says whether an attempt for `endpoint` may run now, for example false while the account of its
 * owner is suspended. False follows `webhooks.inactive`. An error holds the attempt for `holdMs`.
 */
export type DeliveryGate = (endpoint: Endpoint, ctx: ResolveContext) => boolean | Promise<boolean>;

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
  /** The bus that gets the endpoint events of `events.mts` after each change commits. */
  readonly events?: Pick<EventBus, 'emit'> | undefined;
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
  /**
   * The signing secret, for a receiver that has its own key: 32 to 256 printable ASCII characters
   * without a space. Set at create only; `rotateSecret` changes it. Absent: the service makes one.
   */
  secret?: string | undefined;
}

/** `secret` is the new signing secret, with the rules of `EndpointInput.secret`. Absent: the service makes one. */
export interface RotateOptions extends WriteOptions {
  secret?: string | undefined;
}

/**
 * The fields that `updateEndpoint` changes. `disabledReason` goes with `active: false` and marks
 * the endpoint off as the service does: `disabled_at` and the reason, for example `account`. A null
 * reason sets `disabled_at` and no reason, for an endpoint that its owner turns off.
 */
export type EndpointPatch = { [K in Exclude<keyof EndpointInput, 'secret'>]?: EndpointInput[K] | undefined } & { disabledReason?: string | null | undefined };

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

export type { Paged } from '@launchwrighthq/db';

export interface DeliveryFilter extends PageInput {
  endpointId?: string | undefined;
  status?: DeliveryStatus | undefined;
}


/** The webhook service on a `Db`. `webhooksProvider` binds it under `WEBHOOKS`. */
export class WebhookService {
  private readonly store: WebhookStore;
  private readonly endpoints: WebhookEndpoints;
  private readonly outbox: WebhookOutbox;
  private readonly attempts: WebhookAttempts;
  private readonly ping: WebhookPing;

  constructor(deps: WebhookDeps, cfg: WebhooksConfig) {
    this.store = new WebhookStore(deps, cfg);
    this.endpoints = new WebhookEndpoints(this.store);
    this.outbox = new WebhookOutbox(this.store);
    this.attempts = new WebhookAttempts(this.store, this.outbox);
    this.ping = new WebhookPing(this.store, this.outbox, this.attempts);
  }

  // Endpoints. Each call needs `webhooks.read` or `webhooks.write` in `actor.tenantId`.

  /** Adds an endpoint. Returns it with its signing secret: `input.secret`, or a new one. The table keeps it sealed. */
  createEndpoint(actor: Actor, input: EndpointInput, opts: WriteOptions = {}): Promise<{ endpoint: Endpoint; secret: string }> {
    return this.endpoints.createEndpoint(actor, input, opts);
  }

  /** Changes the URL, the event filter, the description or `active`, and with `active: false` the `disabledReason`. A new URL passes the URL check again. */
  updateEndpoint(actor: Actor, id: string, patch: EndpointPatch, opts: WriteOptions = {}): Promise<Endpoint> {
    return this.endpoints.updateEndpoint(actor, id, patch, opts);
  }

  /** Removes an endpoint and its delivery log. A scheduled attempt then finds no delivery and stops. */
  deleteEndpoint(actor: Actor, id: string, opts: WriteOptions = {}): Promise<void> {
    return this.endpoints.deleteEndpoint(actor, id, opts);
  }

  /** Replaces the signing secret with `opts.secret`, or a new one, and returns it. The old secret stops working at once. */
  rotateSecret(actor: Actor, id: string, opts: RotateOptions = {}): Promise<string> {
    return this.endpoints.rotateSecret(actor, id, opts);
  }

  /** The endpoints of the tenant, newest first. `opts.owner` narrows to the endpoints of one owner. */
  listEndpoints(actor: Actor, opts: { owner?: EndpointOwner } = {}): Promise<Endpoint[]> {
    return this.endpoints.listEndpoints(actor, opts);
  }

  getEndpoint(actor: Actor, id: string): Promise<Endpoint | undefined> {
    return this.endpoints.getEndpoint(actor, id);
  }

  /** One page of the endpoints of the tenant, newest first, and the count of every endpoint. */
  pageEndpoints(actor: Actor, page: PageInput = {}): Promise<Paged<Endpoint>> {
    return this.endpoints.pageEndpoints(actor, page);
  }

  /** The delivery log of the tenant, newest first. */
  listDeliveries(actor: Actor, filter: DeliveryFilter = {}): Promise<Delivery[]> {
    return this.outbox.listDeliveries(actor, filter);
  }

  /** One page of the delivery log of the tenant, newest first, and the count that matches `filter`. */
  pageDeliveries(actor: Actor, filter: DeliveryFilter = {}): Promise<Paged<Delivery>> {
    return this.outbox.pageDeliveries(actor, filter);
  }

  /** Sends a delivered or failed delivery again, with the same id and body and a full set of attempts. */
  resend(actor: Actor, deliveryId: string, opts: WriteOptions = {}): Promise<Delivery> {
    return this.outbox.resend(actor, deliveryId, opts);
  }

  // Sending. These calls have no actor: the code of the project calls them.

  /** Queues one event for one endpoint, whatever its event filter. Pass `tx` to join the caller's transaction. */
  send(endpointId: string, event: OutboundEvent, opts: { tx?: Db } = {}): Promise<string> {
    return this.outbox.send(endpointId, event, opts);
  }

  /** Queues an event for each active endpoint of the tenant (or of `opts.owner`) whose filter takes it. */
  publish(eventName: string, payload: unknown, tenantId: string, opts: { id?: string; tx?: Db; owner?: EndpointOwner } = {}): Promise<string[]> {
    return this.outbox.publish(eventName, payload, tenantId, opts);
  }

  /** Sends one event to one endpoint now, also when it is off, with no retry. `record` keeps the attempt as a delivery row. */
  test(endpointId: string, event: OutboundEvent, opts: { record?: boolean } = {}): Promise<TestResult> {
    return this.ping.test(endpointId, event, opts);
  }

  /** Runs attempt `attempt` of a delivery: the body of the `webhooks.deliver` job. */
  deliver(tenantId: string, deliveryId: string, attempt: number): Promise<Delivery | undefined> {
    return this.attempts.deliver(tenantId, deliveryId, attempt);
  }

  /** Deletes the delivered rows older than `webhooks.retentionDays`. Returns the count. */
  prune(opts: WriteOptions = {}): Promise<number> {
    return this.attempts.prune(opts);
  }

  /** Registers the payload resolver of `event`. Register it at boot on every replica. */
  resolver(event: string, resolve: PayloadResolver): void {
    this.outbox.resolver(event, resolve);
  }

  /** Registers the delivery gate. Register it at boot on every replica. Throws `webhooks.gate.duplicate` for a second gate. */
  gate(check: DeliveryGate): void {
    if (this.store.gate !== undefined) throw new LaunchwrightError('webhooks.gate.duplicate', 'The webhook service has a delivery gate already.');
    this.store.gate = check;
  }
}


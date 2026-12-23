// The shared part of `WebhookService`: config, permission checks, the tenant-scoped tables and the
// checks of a page and an event name. The other parts get it in their constructor.
import { type Db, pageWindow, scopedQuery, type ScopedQuery, tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { and, desc, eq, isNull, type SQL } from 'drizzle-orm';
import type { WebhooksConfig } from '../config.mts';
import { DELIVERY_STATUSES, deliveries, endpoints, type EndpointRow } from '../schema.mts';
import { PayloadResolvers } from './resolvers.mts';
import type { Delivery, DeliveryFilter, DeliveryGate, Endpoint, EndpointOwner, PageInput, WebhookDeps } from './webhooks.mts';

/** An event name: dotted snake case, for example `order.paid`. */
export const EVENT_NAME = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;
/** An entry of an endpoint's event filter: an event name, `<prefix>.*`, or `*`. */
export const EVENT_PATTERN = /^(\*|[a-z][a-z0-9_]*(\.[a-z0-9_]+)*(\.\*)?)$/;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OWNER_PART = /^[A-Za-z0-9_.:-]{1,128}$/;

/** A signing secret of the caller. 32 characters are 128 bits as hex, so one signed request gives no key to guess offline. */
const endpointSecret = z.string().regex(/^[\x21-\x7e]{32,256}$/, 'A secret is 32 to 256 printable ASCII characters without a space');

export const rotateInput = z.object({ secret: endpointSecret.optional() });

export const endpointInput = z.object({
  url: z.string().min(1),
  events: z.array(z.string().regex(EVENT_PATTERN)).min(1).max(100),
  description: z.string().max(500).nullable().optional(),
  active: z.boolean().optional(),
  owner: z.object({ kind: z.string().regex(OWNER_PART), id: z.string().regex(OWNER_PART) }).optional(),
  disabledReason: z.string().min(1).max(64).nullable().optional(),
  secret: endpointSecret.optional(),
});

/** The owner condition of an endpoint query: that owner, or no owner when `owner` is absent. */
export function ownerIs(owner: EndpointOwner | undefined): SQL {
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

export function publicEndpoint(row: EndpointRow): Endpoint {
  const rest: Partial<EndpointRow> = { ...row };
  delete rest.secret;
  return rest as Endpoint;
}

export function notFound(kind: 'endpoint' | 'delivery', id: string, tenantId: string): LaunchwrightError {
  return new LaunchwrightError(`webhooks.${kind}.not-found`, `Webhook ${kind} ${id} does not exist in this tenant.`, { context: { id, tenantId } });
}

/** The tables, the checks and the payload resolvers that every part of the service shares. */
export class WebhookStore {
  readonly resolvers = new PayloadResolvers();
  /** The delivery gate of the project, registered in code at boot on every replica. */
  gate: DeliveryGate | undefined;

  constructor(
    readonly deps: WebhookDeps,
    readonly cfg: WebhooksConfig,
  ) {}

  /** The attempts of one delivery: the length of `retry.scheduleMs`, else `maxAttempts`. */
  maxAttempts(): number {
    return this.cfg.retry?.scheduleMs?.length ?? this.cfg.maxAttempts;
  }

  /** The due time of attempt 1 of a delivery created or resent at `start`: `retry.scheduleMs[0]` later. */
  firstAttemptAt(start: Date): Date {
    return new Date(start.getTime() + (this.cfg.retry?.scheduleMs?.[0] ?? 0));
  }

  checkEventName(name: string): void {
    if (!EVENT_NAME.test(name)) {
      throw new LaunchwrightError('webhooks.event.name', `Event name "${name}" is invalid. Use dotted snake case, for example order.paid.`, { context: { event: name } });
    }
  }

  /** Checks `limit` and `offset` of a page. Throws `db.page.invalid` (the limit) or `webhooks.list.offset`. */
  checkPage(page: PageInput, defaultLimit: number): { limit: number; offset: number } {
    const { limit } = pageWindow(page.limit === undefined ? {} : { pageSize: page.limit }, { size: defaultLimit });
    const offset = page.offset ?? 0;
    if (!Number.isInteger(offset) || offset < 0) {
      throw new LaunchwrightError('webhooks.list.offset', 'The page offset must be an integer of 0 or more.', { context: { offset } });
    }
    return { limit, offset };
  }

  /** The conditions of a delivery filter, or undefined when no delivery can match it. Throws `webhooks.list.status`. */
  deliveryConditions(filter: DeliveryFilter): SQL[] | undefined {
    if (filter.status !== undefined && !DELIVERY_STATUSES.includes(filter.status)) {
      throw new LaunchwrightError('webhooks.list.status', `A delivery status is one of ${DELIVERY_STATUSES.join(', ')}.`, { context: { status: filter.status } });
    }
    if (filter.endpointId !== undefined && !UUID.test(filter.endpointId)) return undefined;
    const conditions: SQL[] = [];
    if (filter.endpointId !== undefined) conditions.push(eq(deliveries.endpointId, filter.endpointId));
    if (filter.status !== undefined) conditions.push(eq(deliveries.status, filter.status));
    return conditions;
  }

  selectDeliveries(tenantId: string, conditions: SQL[], page: { limit: number; offset: number }): Promise<Delivery[]> {
    return this.deps.db
      .select()
      .from(deliveries)
      .where(this.deliveriesOf(this.deps.db, tenantId).where(...conditions))
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(page.limit)
      .offset(page.offset);
  }

  async authorize(actor: Actor, permission: 'webhooks.read' | 'webhooks.write'): Promise<void> {
    if (await this.deps.rbac.can(actor, permission, actor.tenantId)) return;
    throw new LaunchwrightError('webhooks.forbidden', `This call needs permission "${permission}".`, { context: { userId: actor.userId, permission } });
  }

  async findEndpoint(tenantId: string, id: string): Promise<EndpointRow | undefined> {
    if (!UUID.test(id)) return undefined;
    return this.endpointsOf(this.deps.db, tenantId).first(eq(endpoints.id, id));
  }

  async requireEndpoint(tenantId: string, id: string): Promise<EndpointRow> {
    const row = await this.findEndpoint(tenantId, id);
    if (!row) throw notFound('endpoint', id, tenantId);
    return row;
  }

  /** Runs `fn` in the caller's transaction, or in a new one. */
  within<T>(tx: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
    return tx ? fn(tx) : this.deps.db.transaction(fn);
  }

  endpointsOf(db: Db, tenantId: string): ScopedQuery<typeof endpoints> {
    return scopedQuery(db, endpoints, tenantScope(tenantId));
  }

  deliveriesOf(db: Db, tenantId: string): ScopedQuery<typeof deliveries> {
    return scopedQuery(db, deliveries, tenantScope(tenantId));
  }
}

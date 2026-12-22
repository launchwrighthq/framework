// The event outbox: an event row commits with the state change, and the relay
// delivers it after the commit.
import { AsyncLocalStorage } from 'node:async_hooks';
import { type Db, TENANT_SCOPE, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import {
  type Clock,
  type Container,
  type EventBus,
  type EventDef,
  type EventExecutor,
  type EventHandler,
  LaunchwrightError,
  type Logger,
  runWithTrace,
  systemClock,
  type TraceCarrier,
  traceCarrier,
  traceFromCarrier,
} from '@launchwrighthq/kernel';
import { and, asc, eq, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { errorText } from '../drivers/queue/contract.mts';
import { outboxDeliveries, outboxEvents } from '../schema.mts';
import { deadEvents, deliveredEvents, runCleanup } from './cleanup.mts';
import type { EffectQuota } from './effects.mts';
import { backoffMs, isPermanent } from './job.mts';
import { type OutboxContext, outboxContext } from './outbox-effects.mts';
import { EFFECT_ESCALATED } from './reconcile.mts';
import { silentLog } from './silent-log.mts';
import { type AppContainer, inTenantOf, rowTenant } from './tenants.mts';

/** Who caused an event (contracts/events/envelope.schema.json). */
export interface EventActor {
  type: 'user' | 'admin' | 'api_key' | 'service' | 'system';
  id: string | null;
}

/** One event as contracts/events/envelope.schema.json gives it. */
export interface EventEnvelope<P = unknown> {
  id: string;
  name: string;
  version: number;
  occurred_at: string;
  tenant_id: string | null;
  actor: EventActor;
  payload: P;
  /** The trace of the writer. An event written outside a trace has none. */
  trace?: TraceCarrier;
}

export interface OutboxEvent {
  /** `<module>.<event>` in snake case, for example `auth.user_created`. */
  name: string;
  payload: unknown;
  /** The tenant of the event. Null for a system event. Default the ambient tenant. The outbox never reads it from the payload. */
  tenantId?: string | null;
  /** The payload schema version. Default 1. */
  version?: number;
  /** Default `{ type: 'system', id: null }`. */
  actor?: EventActor;
  /**
   * Rows with one ordering key reach the listeners one at a time, in `occurred_at` order: the relay
   * takes a row only when no earlier row of the key waits. A dead row does not hold the later ones.
   * Default none.
   */
  orderingKey?: string | null;
}

/**
 * A listener that runs after the commit. It gets each event at least once, so it drops a second
 * delivery by `id`, or makes each external call through `ctx.effect`.
 */
export type OutboxHandler<P = unknown> = (event: EventEnvelope<P>, ctx: OutboxContext) => Promise<void> | void;

export interface OutboxListenerOptions {
  /**
   * The name of the listener in `queue_outbox_deliveries`, unique per event name. A retry of an
   * event skips each listener whose row has `delivered_at`. Default `<event>#<n>`, where n counts
   * the listeners of that event from 1 in the order they were added; give a name when that order
   * can change between releases.
   */
  name?: string;
}

interface Listener {
  name: string;
  handler: OutboxHandler;
}

/** The default lease of a claimed outbox batch. */
export const DEFAULT_LEASE_MS = 60_000;

const NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

/**
 * The event names that belong to the queue module. A `queue.dispatch` row makes the relay enqueue a
 * job, so an app event or a public outbox write with such a name is refused.
 */
const RESERVED_PREFIX = 'queue.';

/** The events of the queue module that the event bus carries, so the transport writes them. */
const BUS_EVENTS: ReadonlySet<string> = new Set([EFFECT_ESCALATED]);

/** The transaction and the defaults that `outbox.within()` gives to events emitted inside it. */
interface WithinContext {
  tx: Db;
  tenantId?: string | null;
  actor?: EventActor;
}

const context = new AsyncLocalStorage<WithinContext>();

/** `tx` as a Db. Throws `queue.outbox.executor` when `tx` is not a Db of the db module. */
function asDb(name: string, tx: EventExecutor): Db {
  if (typeof (tx as Partial<Db>).insert !== 'function') {
    throw new LaunchwrightError('queue.outbox.executor', `The tx of event "${name}" is not a Db. Pass the Db of the transaction, such as opts.tx.`, { context: { name } });
  }
  return tx as Db;
}

/** Throws `queue.event.reserved` for a name in the reserved `queue.` namespace. */
function refuseReserved(name: string): void {
  if (name.startsWith(RESERVED_PREFIX)) {
    throw new LaunchwrightError('queue.event.reserved', `Event name "${name}" is reserved. Only the queue module writes events whose name starts with "${RESERVED_PREFIX}".`, {
      context: { name },
    });
  }
}

/**
 * Writes one event row in `tx`, the transaction of the state change. Returns the event id.
 * Throws `queue.outbox.name` for a name that is not `<module>.<event>` in snake case, and
 * `queue.event.reserved` for a name that starts with `queue.`.
 */
export async function writeOutbox(tx: Db, event: OutboxEvent): Promise<string> {
  refuseReserved(event.name);
  return writeQueueEvent(tx, event);
}

/**
 * Writes one event row without the `queue.` namespace check. Internal to the queue module: the
 * package index does not export it, and the event bus transport does not call it.
 */
export async function writeQueueEvent(tx: Db, event: OutboxEvent): Promise<string> {
  if (!NAME.test(event.name) && !BUS_EVENTS.has(event.name)) {
    throw new LaunchwrightError('queue.outbox.name', `Event name "${event.name}" is invalid. Use <module>.<event> in snake case, for example auth.user_created.`, {
      context: { name: event.name },
    });
  }
  const payload = event.payload === undefined ? {} : event.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new LaunchwrightError('queue.outbox.payload', `The payload of event "${event.name}" must be a JSON object.`, { context: { name: event.name } });
  }
  const [row] = await tx
    .insert(outboxEvents)
    .values({
      name: event.name,
      version: event.version ?? 1,
      tenantId: rowTenant(event.tenantId),
      actor: event.actor ?? { type: 'system', id: null },
      payload,
      orderingKey: event.orderingKey ?? null,
      trace: traceCarrier(),
    })
    .returning({ id: outboxEvents.id });
  return (row as { id: string }).id;
}

type Row = typeof outboxEvents.$inferSelect;

function envelope(row: Row): EventEnvelope {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    occurred_at: row.occurredAt.toISOString(),
    tenant_id: row.tenantId,
    actor: row.actor as EventActor,
    payload: row.payload,
    ...(row.trace !== null ? { trace: row.trace as TraceCarrier } : {}),
  };
}

export interface OutboxOptions {
  /** The container of the app. Its default tenant is the tenant of a listener whose event has none. */
  app?: AppContainer;
  /** The rows that one `relay()` call takes. Default 100. */
  batch?: number;
  /** After this many failed deliveries, a row gets `dead_at` and the relay skips it. Default 10. */
  maxAttempts?: number;
  /** The lease of a claimed batch. A row that is not marked before it ends is delivered again. Default 60 s. */
  leaseMs?: number;
  /** The retry delay of a failed delivery. Default 5 s, cap 1 h. */
  backoff?: { baseMs: number; maxMs: number };
  log?: Logger;
  /** The quota hook of `ctx.effect` options `quota`, read at each listener run. */
  quota?: () => EffectQuota | undefined;
  /** The clock of the lease deadline and the retry time. Default the system clock. */
  clock?: Clock;
  /** The largest saved result of a listener effect in bytes of JSON (config `queue.effects.resultMaxBytes`). */
  effectResultMaxBytes?: number;
}

/** The outbox of one database: listeners, the event bus transport and the relay. */
export class Outbox {
  private readonly handlers = new Map<string, Listener[]>();
  private readonly added = new Map<string, number>();
  private readonly clock: Clock;

  constructor(
    readonly db: Db,
    private readonly opts: OutboxOptions = {},
  ) {
    this.clock = opts.clock ?? systemClock;
  }

  /**
   * Adds a listener that runs after the commit. Returns a function that removes it. Throws
   * `queue.outbox.listener` for a second listener with one name on one event.
   */
  on<P>(event: EventDef<P> | string, handler: OutboxHandler<P>, opts: OutboxListenerOptions = {}): () => void {
    const name = typeof event === 'string' ? event : event.name;
    const list = this.handlers.get(name) ?? [];
    const n = (this.added.get(name) ?? 0) + 1;
    this.added.set(name, n);
    const listener: Listener = { name: opts.name ?? `${name}#${n}`, handler: handler as OutboxHandler };
    if (list.some((l) => l.name === listener.name)) {
      throw new LaunchwrightError('queue.outbox.listener', `Event "${name}" has a listener named "${listener.name}". Give each listener of an event its own name.`, {
        context: { event: name, listener: listener.name },
      });
    }
    list.push(listener);
    this.handlers.set(name, list);
    return () => {
      this.handlers.set(
        name,
        (this.handlers.get(name) ?? []).filter((l) => l !== listener),
      );
    };
  }

  /** Writes one event in `tx`. Throws `queue.event.reserved` for a name that starts with `queue.`. */
  write(tx: Db, event: OutboxEvent): Promise<string> {
    return writeOutbox(tx, event);
  }

  /**
   * The kernel event bus transport. Inside `outbox.within(tx, fn)`, the row joins the transaction
   * of `within()`. Else, with `tx` (the `tx` option of `emit()`), the row joins that transaction.
   * Else the row commits on its own. The tenant is the `tenantId` of `within()`, else the ambient
   * tenant, else null (a system event). A `tenantId` field of the payload never sets the tenant. Throws `queue.event.reserved` for a name that starts
   * with `queue.`, except `queue.effect.escalated`, which the reconcile pass emits.
   */
  async publish(name: string, payload: unknown, tx?: EventExecutor): Promise<void> {
    const ctx = context.getStore();
    const event = { name, payload, ...(ctx?.tenantId !== undefined ? { tenantId: ctx.tenantId } : {}), ...(ctx?.actor ? { actor: ctx.actor } : {}) };
    await (BUS_EVENTS.has(name) ? writeQueueEvent : writeOutbox)(ctx?.tx ?? (tx ? asDb(name, tx) : this.db), event);
  }

  /**
   * Delivers one batch of due rows to the listeners.
   * 1. One `UPDATE` claims the rows with `FOR UPDATE SKIP LOCKED` and sets `lease_until`, and commits.
   *    A row with an ordering key is due only when no earlier row of that key waits.
   * 2. The listeners of each row run outside any relay transaction, so a listener can write through
   *    `DB`. A listener with a delivered row in `queue_outbox_deliveries` does not run again. Each
   *    listener that runs gets its delivery row: `delivered_at`, or `attempts` and `last_error`.
   * 3. One short `UPDATE` per row sets `delivered_at`, or records the failure: a retry with backoff,
   *    or `dead_at` after `maxAttempts` or when every failed listener throws `PermanentJobError`.
   * A relay that stops between step 2 and step 3 leaves the row leased. Another relay takes it again
   * after `lease_until`, so a listener gets each event at least once. Returns the rows taken.
   */
  async relay(): Promise<number> {
    const leaseMs = this.opts.leaseMs ?? DEFAULT_LEASE_MS;
    const deadline = this.clock.now() + leaseMs;
    const rows = await this.claim(leaseMs);
    for (const row of rows) {
      // A row whose lease ended can belong to another relay now. It stays due, so skip it.
      if (this.clock.now() >= deadline) break;
      await this.settle(row, await this.deliver(row));
    }
    return rows.length;
  }

  /** Leases up to `batch` due rows for `leaseMs` in one committed statement, oldest first. */
  private async claim(leaseMs: number): Promise<Row[]> {
    const earlier = sql.identifier(this.db.tableName('queue', 'outbox'));
    // A row of an ordering key waits while an earlier row of the key is neither delivered nor dead.
    const first = sql`not exists (select 1 from ${earlier} as "earlier" where "earlier"."ordering_key" = ${outboxEvents.orderingKey} and "earlier"."delivered_at" is null and "earlier"."dead_at" is null and ("earlier"."occurred_at", "earlier"."id") < (${outboxEvents.occurredAt}, ${outboxEvents.id}))`;
    const due = this.db
      .select({ id: outboxEvents.id })
      .from(outboxEvents)
      .where(
        and(
          isNull(outboxEvents.deliveredAt),
          isNull(outboxEvents.deadAt),
          lte(outboxEvents.availableAt, sql`now()`),
          or(isNull(outboxEvents.leaseUntil), lte(outboxEvents.leaseUntil, sql`now()`)),
          or(isNull(outboxEvents.orderingKey), first),
        ),
      )
      .orderBy(asc(outboxEvents.occurredAt), asc(outboxEvents.id))
      .limit(this.opts.batch ?? 100)
      .for('update', { skipLocked: true });
    // Milliseconds only, so the Date of the claim matches the column in the guard of settle().
    const rows = await this.db
      .update(outboxEvents)
      .set({ leaseUntil: sql`date_trunc('milliseconds', now() + ${leaseMs} * interval '1 millisecond')` })
      // An array subquery runs once. Postgres can run an IN subquery once per row, past its limit.
      .where(sql`${outboxEvents.id} = any(array${due})`)
      .returning();
    return rows.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id));
  }

  /**
   * Marks one claimed row delivered, or records its failure, in one short statement. The statement
   * names the lease of the claim, so it does nothing when the lease ended and another relay took the row.
   */
  protected async settle(row: Row, result: { error: string | undefined; permanent: boolean }): Promise<void> {
    const mine = and(eq(outboxEvents.id, row.id), row.leaseUntil ? eq(outboxEvents.leaseUntil, row.leaseUntil) : isNull(outboxEvents.leaseUntil));
    const set = result.error === undefined ? { deliveredAt: sql`now()`, leaseUntil: null } : this.failure(row, result.error, result.permanent);
    const updated = await this.db.update(outboxEvents).set(set).where(mine).returning({ id: outboxEvents.id });
    if (updated.length === 0) this.opts.log?.warn('queue.outbox.lease_lost', { event: row.name, id: row.id });
  }

  /** The columns of a failed delivery: a retry with backoff, or `dead_at`. */
  private failure(row: Row, error: string, permanent: boolean) {
    const attempts = row.attempts + 1;
    const dead = permanent || attempts >= (this.opts.maxAttempts ?? 10);
    this.opts.log?.warn('queue.outbox.delivery_failed', { event: row.name, id: row.id, attempts, dead, error });
    return {
      attempts,
      lastError: error,
      leaseUntil: null,
      ...(dead ? { deadAt: sql`now()` } : { availableAt: new Date(this.clock.now() + backoffMs(attempts, this.opts.backoff)) }),
    };
  }

  /**
   * Runs every listener of the row inside the trace and the tenant of the row. Returns the joined errors, or
   * undefined when all pass, and whether every error is permanent.
   */
  private deliver(row: Row): Promise<{ error: string | undefined; permanent: boolean }> {
    return runWithTrace(traceFromCarrier(row.trace), () => this.deliverIn(row));
  }

  private async deliverIn(row: Row): Promise<{ error: string | undefined; permanent: boolean }> {
    const env = envelope(row);
    const errors: string[] = [];
    let permanent = true;
    const listeners = [...(this.handlers.get(row.name) ?? [])];
    const done = await this.delivered(row.id, listeners);
    for (const listener of listeners) {
      if (done.has(listener.name)) continue;
      try {
        await inTenantOf(this.opts.app, row.tenantId, () => listener.handler(env, this.context(row, listener.name)));
      } catch (err) {
        const text = errorText(err);
        errors.push(text);
        permanent &&= isPermanent(err);
        await this.record(row.id, listener.name, text);
        continue;
      }
      await this.record(row.id, listener.name, undefined);
    }
    return errors.length === 0 ? { error: undefined, permanent: false } : { error: errors.join('; '), permanent };
  }

  private context(row: Row, listener: string): OutboxContext {
    const log = this.opts.log ?? silentLog;
    return outboxContext({ db: this.db, eventId: row.id, leaseUntil: row.leaseUntil, listener, log, quota: this.opts.quota?.(), resultMaxBytes: this.opts.effectResultMaxBytes });
  }

  /** The names of the listeners of event `id` that have a delivered row. */
  private async delivered(id: string, listeners: Listener[]): Promise<Set<string>> {
    if (listeners.length === 0) return new Set();
    const rows = await this.db
      .select({ listener: outboxDeliveries.listener })
      .from(outboxDeliveries)
      .where(and(eq(outboxDeliveries.eventId, id), isNotNull(outboxDeliveries.deliveredAt)));
    return new Set(rows.map((r) => r.listener));
  }

  /** Writes the delivery row of one listener run: delivered when `error` is undefined, else one more failed attempt. */
  private async record(id: string, listener: string, error: string | undefined): Promise<void> {
    const values = { eventId: id, listener, attempts: 1, lastError: error ?? null, deliveredAt: error === undefined ? sql`now()` : null };
    await this.db
      .insert(outboxDeliveries)
      .values(values)
      .onConflictDoUpdate({
        target: [outboxDeliveries.eventId, outboxDeliveries.listener],
        set: {
          attempts: sql`${outboxDeliveries.attempts} + 1`,
          lastError: sql`excluded.last_error`,
          deliveredAt: sql`excluded.delivered_at`,
          updatedAt: sql`now()`,
        },
      });
  }

  /** Deletes delivered and dead rows older than `before`, with their delivery rows. Returns the count of events. */
  async prune(before: Date, opts: WriteOptions & { chunk?: number } = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).prune(before, opts.chunk === undefined ? {} : { chunk: opts.chunk });
    return (await runCleanup(this.db, deliveredEvents(before), opts.chunk)) + (await runCleanup(this.db, deadEvents(before), opts.chunk));
  }
}

/**
 * Makes `bus.on(event, handler)` add the handler to the outbox, so the relay runs it after the commit
 * and the bus runs it never at `emit()`. Each delivery gets a new scope of `container`, with
 * `TENANT_SCOPE` for an event of a tenant, and the payload
 * as the outbox row holds it (JSON). The queue provider calls it in `register()` when
 * `queue.outbox.transport` is true. A handler added before that call stays in process.
 */
export function relayEventHandlers(bus: EventBus, container: Container, box: () => Outbox): void {
  bus.on = <T,>(event: EventDef<T>, handler: EventHandler<T>): (() => void) =>
    box().on<T>(event.name, async (e) => {
      const scope = container.createScope();
      try {
        if (e.tenant_id !== null) scope.instance(TENANT_SCOPE, tenantScope(e.tenant_id));
        await handler(e.payload, scope);
      } finally {
        await scope.dispose();
      }
    });
}

/**
 * The bound outboxes, the latest last. `outbox` has no app, so it uses the latest. Two apps in one
 * process each bind their own, and the shutdown of one leaves the other bound.
 */
const bound: Outbox[] = [];

/**
 * Makes `o` the outbox that `outbox.relay()` and `outbox.on()` use. The queue provider calls it at
 * boot. `undefined` unbinds every outbox.
 */
export function bindOutbox(o: Outbox | undefined): void {
  if (o === undefined) {
    bound.length = 0;
    return;
  }
  releaseOutbox(o);
  bound.push(o);
}

/** Unbinds `o`. The outbox bound before it is in use again. The queue provider calls it at shutdown. */
export function releaseOutbox(o: Outbox): void {
  const at = bound.indexOf(o);
  if (at >= 0) bound.splice(at, 1);
}

function current(): Outbox {
  const latest = bound.at(-1);
  if (!latest) {
    throw new LaunchwrightError('queue.outbox.unbound', 'No outbox is bound. Add queueProvider to the app and boot it, or call bindOutbox(new Outbox(db)).');
  }
  return latest;
}

/**
 * The outbox of the booted app.
 * - `write(tx, event)` writes an event row in the transaction of the state change.
 * - `relay()` delivers one batch to the listeners and returns the rows taken.
 * - `on(event, handler)` adds a listener that runs after the commit.
 * - `within(tx, fn, ctx?)` runs `fn` so that `app.events.emit()` inside it writes its row in `tx`.
 */
export const outbox = {
  write: (tx: Db, event: OutboxEvent): Promise<string> => writeOutbox(tx, event),
  relay: (): Promise<number> => current().relay(),
  on: <P,>(event: EventDef<P> | string, handler: OutboxHandler<P>, opts?: OutboxListenerOptions): (() => void) => current().on(event, handler, opts),
  within: <T,>(tx: Db, fn: () => Promise<T>, ctx: { tenantId?: string | null; actor?: EventActor } = {}): Promise<T> => context.run({ tx, ...ctx }, fn),
};

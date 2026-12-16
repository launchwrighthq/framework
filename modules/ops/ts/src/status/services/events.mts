// The event rows of the status app, in table `ops_status_event`.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Severity } from '../../drivers/alerts/contract.mts';
import { type EventRouting, statusEvents } from '../schema.mts';
import type { EventState, StatusEvent } from './event.mts';

/** One stored event. */
export interface StoredEvent {
  id: string;
  event: StatusEvent;
  createdAt: Date;
  routing: EventRouting;
  messages: Record<string, number>;
  resolvedAt: Date | null;
}

type Row = typeof statusEvents.$inferSelect;

/** The routing of an event that no step has looked at yet. */
export const NO_ROUTING: EventRouting = { dropped: false, muted: false, held: false, chats: [], quiet: [], folded: [] };

function eventOf(r: Row): StatusEvent {
  return {
    source: r.source,
    key: r.key,
    severity: r.severity as Severity,
    state: r.state as EventState,
    title: r.title,
    ...(r.body === null ? {} : { body: r.body }),
    ...(Object.keys(r.labels).length === 0 ? {} : { labels: r.labels }),
    ...(r.link === null ? {} : { link: r.link }),
  };
}

const stored = (r: Row): StoredEvent => ({ id: r.id, event: eventOf(r), createdAt: r.createdAt, routing: r.routing, messages: r.messages, resolvedAt: r.resolvedAt });

/** The event rows. Each write method takes `{ tx }`. */
export class StatusEventStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock = systemClock,
  ) {}

  /**
   * Stores an event and gives its id. A mail whose `messageId` is stored already gives undefined
   * and stores nothing; on Postgres a second writer of the same mail waits for the first to commit.
   */
  async insert(event: StatusEvent, routing: EventRouting, opts: WriteOptions = {}): Promise<string | undefined> {
    if (opts.tx) return withTx(this, opts.tx).insert(event, routing);
    const [row] = await this.db
      .insert(statusEvents)
      .values({
        source: event.source,
        key: event.key,
        severity: event.severity,
        state: event.state,
        title: event.title,
        body: event.body ?? null,
        labels: event.labels ?? {},
        link: event.link ?? null,
        mailMessageId: event.mail?.messageId ?? null,
        createdAt: this.clock.date(),
        routing,
      })
      .onConflictDoNothing({ target: statusEvents.mailMessageId })
      .returning({ id: statusEvents.id });
    return row?.id;
  }

  async get(id: string): Promise<StoredEvent | undefined> {
    const [row] = await this.db.select().from(statusEvents).where(eq(statusEvents.id, id)).limit(1);
    return row ? stored(row) : undefined;
  }

  /** The id of the row of a stored mail. */
  async idOfMail(messageId: string): Promise<string | undefined> {
    const [row] = await this.db.select({ id: statusEvents.id }).from(statusEvents).where(eq(statusEvents.mailMessageId, messageId)).limit(1);
    return row?.id;
  }

  /** The events of `key`, newest first. */
  async ofKey(key: string): Promise<StoredEvent[]> {
    return (await this.db.select().from(statusEvents).where(eq(statusEvents.key, key)).orderBy(desc(statusEvents.createdAt))).map(stored);
  }

  /** The firing rows of `key` that no resolved event closed, newest first, locked until `tx` ends. */
  async openFiring(key: string, opts: { tx: Db }): Promise<StoredEvent[]> {
    const rows = await opts.tx
      .select()
      .from(statusEvents)
      .where(and(eq(statusEvents.key, key), eq(statusEvents.state, 'firing'), isNull(statusEvents.resolvedAt)))
      .orderBy(desc(statusEvents.createdAt))
      .for('update');
    return rows.map(stored);
  }

  /** Sets `resolvedAt` of each row, or clears it with null. */
  async setResolved(ids: readonly string[], at: Date | null, opts: WriteOptions = {}): Promise<void> {
    if (ids.length === 0) return;
    if (opts.tx) return withTx(this, opts.tx).setResolved(ids, at);
    await this.db.update(statusEvents).set({ resolvedAt: at }).where(inArray(statusEvents.id, [...ids]));
  }

  async setRouting(id: string, routing: EventRouting, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).setRouting(id, routing);
    await this.db.update(statusEvents).set({ routing }).where(eq(statusEvents.id, id));
  }

  /** Stores the routing and the message id per chat after the sends. */
  async delivered(id: string, routing: EventRouting, messages: Record<string, number>, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).delivered(id, routing, messages);
    await this.db.update(statusEvents).set({ routing, messages }).where(eq(statusEvents.id, id));
  }

  /**
   * Stores the routing and the message ids of a firing row, and gives the row with the resolved
   * event that closed it while its send ran, else undefined. The update waits for the row lock of
   * a resolve (`openFiring`), so either the resolve sees the message ids or this sees the close.
   */
  async deliveredFiring(id: string, routing: EventRouting, messages: Record<string, number>, opts: WriteOptions = {}): Promise<{ firing: StoredEvent; closer: StoredEvent } | undefined> {
    const db = opts.tx ?? this.db;
    const [row] = await db.update(statusEvents).set({ routing, messages }).where(eq(statusEvents.id, id)).returning();
    if (row === undefined || row.resolvedAt === null) return undefined;
    const [closer] = await db
      .select()
      .from(statusEvents)
      .where(and(eq(statusEvents.key, row.key), eq(statusEvents.state, 'resolved'), sql`${statusEvents.routing}->'inFlight' @> ${JSON.stringify([id])}::jsonb`))
      .orderBy(desc(statusEvents.createdAt))
      .limit(1);
    return closer === undefined ? undefined : { firing: stored(row), closer: stored(closer) };
  }

  /** Adds the chats and the message ids of a late resolved reply to a row, and keeps the ones it holds. */
  async addDelivered(id: string, chats: readonly string[], messages: Record<string, number>, opts: WriteOptions = {}): Promise<void> {
    const db = opts.tx ?? this.db;
    await db
      .update(statusEvents)
      .set({
        routing: sql`jsonb_set(${statusEvents.routing}, '{chats}', coalesce(${statusEvents.routing}->'chats', '[]'::jsonb) || ${JSON.stringify(chats)}::jsonb)`,
        messages: sql`${statusEvents.messages} || ${JSON.stringify(messages)}::jsonb`,
      })
      .where(eq(statusEvents.id, id));
  }

  /** True when a resolve closed the row of `id`, read under its row lock until `tx` ends. */
  async closed(id: string, opts: { tx: Db }): Promise<boolean> {
    const [row] = await opts.tx.select({ resolvedAt: statusEvents.resolvedAt }).from(statusEvents).where(eq(statusEvents.id, id)).for('update');
    return row !== undefined && row.resolvedAt !== null;
  }

  async delete(id: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).delete(id);
    await this.db.delete(statusEvents).where(eq(statusEvents.id, id));
  }

  /** Deletes the rows created before `before`. Gives the count. */
  async prune(before: Date, opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).prune(before);
    return (await this.db.delete(statusEvents).where(lt(statusEvents.createdAt, before)).returning({ id: statusEvents.id })).length;
  }
}

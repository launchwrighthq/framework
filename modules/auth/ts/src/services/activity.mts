// The user's own security log (`auth_events`) and the sink of the kernel events of `auth`.
import { and, desc, eq, lt } from 'drizzle-orm';
import { type Db, deleteInChunks, withTx, type WriteOptions } from '@launchwrighthq/db';
import type { EventDef } from '@launchwrighthq/kernel';
import { events, type Place } from '../schema/index.mts';

/** The kinds of `auth_events`. */
export type AuthEventKind =
  | 'sign-in'
  | 'sign-in.failed'
  | 'locked'
  | 'session.ended'
  | 'device.new'
  | 'identity.linked'
  | 'identity.unlinked'
  | 'merged'
  | 'totp.on'
  | 'totp.off'
  | 'recovery.used'
  | 'password.changed';

export interface AuthEventInput {
  tenantId: string;
  kind: AuthEventKind;
  at: Date;
  userId?: string | null;
  sessionId?: string | null;
  deviceId?: string | null;
  place?: Place;
  /** Facts of the kind. Never a secret, a token or a provider subject. */
  detail?: Record<string, unknown>;
}

export type AuthEventRow = typeof events.$inferSelect;

/**
 * Where a kernel event of `auth` goes. The provider binds the `queue` outbox (`writeOutbox` in
 * `tx`) when the app has it, else the kernel event bus.
 */
export type EventSink = (tx: Db, name: string, payload: unknown, tenantId: string | null) => Promise<void>;

/** Writes `auth_events` rows and kernel events in the transaction of a change. */
export class AuthActivity {
  constructor(
    protected readonly db: Db,
    protected readonly sink: () => EventSink,
  ) {}

  /** Writes one `auth_events` row in `tx`. */
  async record(tx: Db, input: AuthEventInput): Promise<void> {
    await tx.insert(events).values({
      tenantId: input.tenantId,
      at: input.at,
      kind: input.kind,
      userId: input.userId ?? null,
      sessionId: input.sessionId ?? null,
      deviceId: input.deviceId ?? null,
      place: input.place ?? {},
      detail: input.detail ?? {},
    });
  }

  /** Sends one kernel event through the sink, in `tx`. */
  emit<T>(tx: Db, event: EventDef<T>, payload: T, tenantId: string | null): Promise<void> {
    return this.sink()(tx, event.name, payload, tenantId);
  }

  /** The events of one user, newest first. `before` pages back from an earlier answer. */
  async list(tenantId: string, userId: string, query: { limit: number; before?: Date }): Promise<AuthEventRow[]> {
    return this.db
      .select()
      .from(events)
      .where(and(eq(events.tenantId, tenantId), eq(events.userId, userId), query.before !== undefined ? lt(events.at, query.before) : undefined))
      .orderBy(desc(events.at), desc(events.id))
      .limit(query.limit);
  }

  /** Deletes the rows older than `before`. Gives the count. */
  async purge(before: Date, opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).purge(before);
    return deleteInChunks(this.db, events, events.id, lt(events.at, before));
  }
}

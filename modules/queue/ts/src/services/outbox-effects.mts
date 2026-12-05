// `ctx.effect` for an outbox listener, keyed by the event id and the listener name.
import type { Db } from '@launchwrighthq/db';
import type { Logger } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import { outboxEvents } from '../schema.mts';
import { PostgresEffectStore } from './effect-store.mts';
import type { EffectOptions, EffectQuota } from './effects.mts';
import { EffectLedger } from './ledger.mts';
import { stamp } from './sql.mts';

/** The ledger key of the effects of one listener run on one event. The Python queue uses the same key. */
export function outboxEffectKey(eventId: string, listener: string): string {
  return `${eventId}:${listener}`;
}

/**
 * The ledger of one claimed outbox row. The move to `submitted` checks the lease of the claim, as a
 * job effect checks the job lease. An outbox effect has no job, so its `job_id` stays null.
 */
export class OutboxEffectStore extends PostgresEffectStore {
  constructor(
    db: Db,
    private readonly eventId: string,
    private readonly leaseUntil: Date | null,
  ) {
    super(db);
  }

  protected override fence(_jobId: string, _owner: string, now: SQL): SQL {
    return sql`select null::uuid as id from ${outboxEvents} where id = ${this.eventId} and lease_until = ${stamp(this.leaseUntil)}
      and lease_until > ${now} and delivered_at is null and dead_at is null`;
  }
}

/** The second argument of an outbox listener. */
export interface OutboxContext {
  readonly eventId: string;
  readonly listener: string;
  /** The idempotency key that each call of this listener run gets. */
  readonly key: string;
  /**
   * Runs `call(key)` at most once for the pair (`name`, `key`), as `ctx.effect` of a job does. A
   * confirmed effect returns its saved result with no call. An effect that waits for reconcile
   * throws `WaitFor`, so the relay delivers the row again with backoff.
   */
  effect<T>(name: string, call: (key: string) => Promise<T>, options?: EffectOptions): Promise<T>;
}

export interface OutboxContextInput {
  db: Db;
  eventId: string;
  /** The lease of the claim. Null matches no row, so `effect` throws `queue.lease.lost`. */
  leaseUntil: Date | null;
  listener: string;
  log: Logger;
  quota?: EffectQuota | undefined;
  /** The largest saved result in bytes of JSON (config `queue.effects.resultMaxBytes`). */
  resultMaxBytes?: number | undefined;
}

/** No job waits for an outbox effect: the next delivery of the row reads the settled row. */
async function noResume(): Promise<number> {
  return 0;
}

/** The context of one listener run on one claimed outbox row. */
export function outboxContext(i: OutboxContextInput): OutboxContext {
  const key = outboxEffectKey(i.eventId, i.listener);
  const ledger = new EffectLedger(new OutboxEffectStore(i.db, i.eventId, i.leaseUntil), noResume, i.log, i.quota, i.resultMaxBytes);
  return {
    eventId: i.eventId,
    listener: i.listener,
    key,
    effect: <T,>(name: string, call: (key: string) => Promise<T>, options?: EffectOptions): Promise<T> => ledger.run(i.eventId, `outbox:${i.listener}`, name, key, call, options),
  };
}

// The tables of the queue module. `lw db schema` reads them from `@launchwrighthq/queue/schema`.
import { col, table, tableName } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const tz = () => timestamp({ withTimezone: true, mode: 'date' });

/**
 * The job table of contracts/jobs/table.json. Table key `queue.jobs`, default name `queue_jobs`.
 * The partial claim, lease and dedupe indexes of `x-indexes` are part of the schema, so
 * `lw db diff` writes them. Their names follow the table map: `<table>_claim`, `<table>_lease`,
 * `<table>_dedupe`.
 */
export const jobs = table(
  'queue',
  'jobs',
  {
    id: col.id(),
    kind: text().notNull(),
    payload: jsonb().notNull().default(sql`'{}'::jsonb`),
    state: text().notNull().default('queued'),
    priority: smallint().notNull().default(0),
    runAt: tz().notNull().defaultNow(),
    attempts: integer().notNull().default(0),
    maxAttempts: integer().notNull().default(5),
    leaseOwner: text(),
    leaseUntil: tz(),
    lastError: text(),
    dedupeKey: text(),
    tenantId: uuid(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
    leaseLosses: integer().notNull().default(0),
    cancelRequestedAt: tz(),
    pausedFrom: text(),
    /** The return value of the handler, at most 64 KB of JSON. */
    result: jsonb(),
    /** Grows by 1 each time the job becomes claimable. A worker drops a wake with a lower one. */
    generation: integer().notNull().default(0),
    /** Handler state that a run saves for the next run of the job (`ctx.save_state` of Python). */
    stateData: jsonb(),
    /** Only a worker with this affinity claims the job. Null: any Python worker; a TS worker claims only these. */
    affinity: text(),
    /** The wait event that the job resumes when it moves to `succeeded`, `dead` or `cancelled`, in the transaction of the move. */
    notify: text(),
    /** The trace of the producer, `{ traceparent, request_id }`, which the worker continues. */
    trace: jsonb(),
  },
  (t) => {
    const name = tableName('queue', 'jobs');
    return [
      index().on(t.state, t.priority, t.runAt),
      index().on(t.state, t.leaseUntil),
      index().on(t.kind, t.dedupeKey),
      // `priority DESC` with the Postgres default NULLS FIRST, so `ORDER BY priority DESC, run_at` uses it.
      index(`${name}_claim`).on(t.priority.desc().nullsFirst(), t.runAt).where(sql`${t.state} in ('queued', 'failed')`),
      index(`${name}_lease`).on(t.leaseUntil).where(sql`${t.state} = 'running'`),
      uniqueIndex(`${name}_dedupe`).on(t.kind, t.dedupeKey).where(sql`${t.dedupeKey} is not null and ${t.state} in ('queued', 'running', 'failed', 'waiting', 'paused')`),
      // The filter of the retention cleanup.
      index(`${name}_ended`).on(t.updatedAt).where(sql`${t.state} in ('succeeded', 'dead', 'cancelled')`),
    ];
  },
);

/**
 * The effect ledger of contracts/jobs/effects.json. Table key `queue.effects`.
 * `job_id` is null for an effect of an outbox listener and for one that a producer reserved
 * before its job. It has no foreign key: retention keeps an `uncertain` effect after its job.
 */
export const effects = table(
  'queue',
  'effects',
  {
    id: col.id(),
    jobId: uuid(),
    name: text().notNull(),
    key: text().notNull(),
    state: text().notNull().default('reserved'),
    policy: text().notNull().default('reconcile'),
    payload: jsonb().notNull().default(sql`'{}'::jsonb`),
    result: jsonb(),
    lastError: text(),
    calls: integer().notNull().default(0),
    checks: integer().notNull().default(0),
    nextCheckAt: tz(),
    holder: text(),
    createdAt: col.createdAt(),
    submittedAt: tz(),
    settledAt: tz(),
  },
  (t) => {
    const name = tableName('queue', 'effects');
    return [
      uniqueIndex(`${name}_key`).on(t.name, t.key),
      index(`${name}_job`).on(t.jobId),
      index(`${name}_reconcile`).on(t.nextCheckAt).where(sql`${t.state} = 'uncertain'`),
      index(`${name}_settled`).on(t.settledAt).where(sql`${t.state} in ('confirmed', 'failed')`),
    ];
  },
);

/** Paused job kinds. The claim skips a kind that matches a pattern, for example `tenant.*`. */
export const pauses = table('queue', 'pauses', {
  pattern: text().primaryKey(),
  actorId: text().notNull(),
  reason: text().notNull(),
  createdAt: col.createdAt(),
});

/** The event outbox of contracts/events/envelope.schema.json, plus the relay columns. */
export const outboxEvents = table(
  'queue',
  'outbox',
  {
    id: col.id(),
    name: text().notNull(),
    version: integer().notNull().default(1),
    occurredAt: tz().notNull().defaultNow(),
    tenantId: uuid(),
    actor: jsonb().notNull().default(sql`'{"type":"system","id":null}'::jsonb`),
    payload: jsonb().notNull().default(sql`'{}'::jsonb`),
    attempts: integer().notNull().default(0),
    lastError: text(),
    availableAt: tz().notNull().defaultNow(),
    leaseUntil: tz(),
    deliveredAt: tz(),
    deadAt: tz(),
    /** Rows with one key deliver one at a time, in `occurred_at` order. Null: no order. */
    orderingKey: text(),
    /** The trace of the writer, `{ traceparent, request_id }`, which each listener continues. */
    trace: jsonb(),
  },
  (t) => [
    index().on(t.deliveredAt, t.availableAt),
    index(`${tableName('queue', 'outbox')}_ordering`)
      .on(t.orderingKey, t.occurredAt)
      .where(sql`${t.orderingKey} is not null and ${t.deliveredAt} is null and ${t.deadAt} is null`),
    index(`${tableName('queue', 'outbox')}_dead`).on(t.deadAt).where(sql`${t.deadAt} is not null`),
  ],
);

/**
 * One row per outbox event and listener that ran: the listener name, its delivery time or its
 * last error. A retry of the event runs only the listeners without `delivered_at`. The rows go
 * with their event (`ON DELETE CASCADE`).
 */
export const outboxDeliveries = table(
  'queue',
  'outbox_deliveries',
  {
    eventId: uuid()
      .notNull()
      .references(() => outboxEvents.id, { onDelete: 'cascade' }),
    listener: text().notNull(),
    attempts: integer().notNull().default(0),
    lastError: text(),
    deliveredAt: tz(),
    updatedAt: col.updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.listener] })],
);

/** Inbound message ids that were seen once (webhooks, broker messages). */
export const inbound = table(
  'queue',
  'inbound',
  {
    source: text().notNull(),
    externalId: text().notNull(),
    receivedAt: tz().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.source, t.externalId] }), index().on(t.receivedAt)],
);

/** One row per schedule: the cron and the next due time. */
export const schedules = table('queue', 'schedules', {
  name: text().primaryKey(),
  cron: text().notNull(),
  kind: text().notNull(),
  nextRunAt: tz(),
  lastRunAt: tz(),
  updatedAt: col.updatedAt(),
});

/** Every table of the queue module. */
export const queueTables = [jobs, effects, pauses, outboxEvents, outboxDeliveries, inbound, schedules];

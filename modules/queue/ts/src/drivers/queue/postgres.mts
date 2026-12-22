import { type Db, lockClass, uuidv7 } from '@launchwrighthq/db';
import { BaseDriver, type Clock, LaunchwrightError, type TraceCarrier, z } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { jobs } from '../../schema.mts';
import { checkEnqueue } from '../../services/checks.mts';
import { endedJobs, runCleanup } from '../../services/cleanup.mts';
import { type CancelOutcome, cancelJob, type KindPause, kindPauses, notPaused, pauseJob, pauseKind, replayJob, resumeJob, resumeKind, stopCancelledJob } from '../../services/controls.mts';
import { PostgresEffectStore } from '../../services/effect-store.mts';
import { rowsOf } from '../../services/sql.mts';
import { sweepJobs } from '../../services/sweep.mts';
import { resumeEnded, resumeEvent, suspendJob } from '../../services/wait.mts';
import { type ClaimedJob, type DeadJob, type EnqueueInput, enqueueTrace, jobDedupeKey, type KindStats, type LeaseLossPolicy, type LeaseLostHook, QUEUE_SPEC_VERSION, type QueueCapability, type QueueDriver, type Wake } from './contract.mts';

/** The advisory lock class of an enqueue with a dedupe key (`queue.dedupe`). The object key is `hashtext(kind || ':' || key)`. */
export const DEDUPE_LOCK = lockClass('queue.dedupe');

const LIVE = ['queued', 'running', 'failed', 'waiting', 'paused'];

/** The most jobs in one insert of `enqueueMany`: 1,000 rows stay far below the bind limit of Postgres. */
export const ENQUEUE_CHUNK = 1_000;

/** The table names that the Python drivers read from the shared driver config. The TS drivers read the table map. */
export const pythonTableKeys = {
  table: z.string().min(1).optional(),
  inboundTable: z.string().min(1).optional(),
  effectsTable: z.string().min(1).optional(),
  pausesTable: z.string().min(1).optional(),
};

/** Config of the `postgres` driver. The rows live in the project database (`DB`). `url` is for the Python driver. */
export const postgresQueueConfig = z.strictObject({ url: z.string().min(1).optional(), ...pythonTableKeys });

type JobRow = typeof jobs.$inferSelect;
type NewJob = typeof jobs.$inferInsert;

type RawJob = Record<string, unknown>;

function claimed(r: RawJob): ClaimedJob {
  return {
    id: String(r.id),
    kind: String(r.kind),
    payload: r.payload,
    tenantId: r.tenant_id === null ? null : String(r.tenant_id),
    priority: Number(r.priority),
    runAt: r.run_at instanceof Date ? r.run_at : new Date(String(r.run_at)),
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    lastError: (r.last_error as string | null) ?? null,
    dedupeKey: (r.dedupe_key as string | null) ?? null,
    leaseLosses: Number(r.lease_losses),
    generation: Number(r.generation),
    ...(r.trace !== null && r.trace !== undefined ? { trace: r.trace as TraceCarrier } : {}),
  };
}

function stateError(id: string, action: string): LaunchwrightError {
  return new LaunchwrightError('queue.job.state', `Cannot ${action} job ${id}: it is not running under this lease. It was cancelled, or its lease ended.`, {
    context: { id, action },
  });
}

function kindsFilter(kinds: string[]): SQL {
  return kinds.length === 0 ? sql`true` : sql`kind in (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})`;
}

/**
 * The default queue driver: rows in the job table of contracts/jobs/table.json, claimed with
 * `FOR UPDATE SKIP LOCKED`. Each state change is one guarded UPDATE that names the state it leaves.
 * The claim skips a kind that a pattern of `queue.pauses` matches, and a job with an `affinity`,
 * which only a Python worker of that affinity claims. Without `clock`, the times come
 * from the database clock, `now()`. The effect ledger lives in `queue.effects` of the same database.
 */
export class PostgresQueueDriver extends BaseDriver implements QueueDriver {
  readonly effects: PostgresEffectStore;

  constructor(
    protected readonly db: Db,
    name = 'postgres',
    capabilities: QueueCapability[] = ['delay', 'priority', 'deadLetter', 'dedupe', 'transactional', 'notify'],
    readonly clock?: Clock,
  ) {
    super(name, QUEUE_SPEC_VERSION, capabilities);
    this.effects = new PostgresEffectStore(db, () => this.now());
  }

  /** The current time in SQL: `clock` when the driver has one, else the database clock. */
  protected now(): SQL {
    return this.clock ? sql`${this.clock.date().toISOString()}::timestamptz` : sql`now()`;
  }

  private leaseEnd(leaseMs: number): SQL {
    return sql`${this.now()} + ${Math.max(1, Math.round(leaseMs))} * interval '1 millisecond'`;
  }

  /** Called after a change that made jobs claimable. The `rabbitmq` and `bullmq` drivers send a wake message for each. */
  protected woken(_wakes: Wake[]): Promise<void> {
    return Promise.resolve();
  }

  async enqueue(j: EnqueueInput): Promise<string> {
    checkEnqueue(this, j);
    const db = j.tx ?? this.db;
    const values = this.rowOf(j);
    const key = values.dedupeKey;
    if (key == null) {
      const [row] = await db.insert(jobs).values(values).returning({ id: jobs.id });
      return (row as { id: string }).id;
    }
    return db.transaction(async (tx) => {
      // The lock makes "find the live job, else insert" one step for this kind and key.
      await tx.execute(sql`select pg_advisory_xact_lock(${DEDUPE_LOCK}, hashtext(${`${j.kind}:${key}`}))`);
      const [live] = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(and(eq(jobs.kind, j.kind), eq(jobs.dedupeKey, key), inArray(jobs.state, LIVE)))
        .limit(1);
      if (live) return live.id;
      const [row] = await tx.insert(jobs).values(values).returning({ id: jobs.id });
      return (row as { id: string }).id;
    });
  }

  /**
   * Adds `list` with one multi-row insert per `ENQUEUE_CHUNK` jobs, in `tx` when given, and gives
   * the id of each job in the order of `list`. A dedupe key of a live job, or of an earlier entry
   * of `list`, gives that job's id and adds no row. One statement takes the dedupe locks of all
   * keys, in hash order, so two bulk enqueues cannot deadlock.
   */
  async enqueueMany(list: readonly EnqueueInput[], tx?: Db): Promise<string[]> {
    for (const j of list) checkEnqueue(this, tx === undefined ? j : { ...j, tx });
    if (list.length === 0) return [];
    const db = tx ?? this.db;
    const rows = list.map((j) => this.rowOf(j));
    if (rows.every((r) => r.dedupeKey == null)) return this.insertMany(db, rows, new Map());
    return db.transaction(async (t) => this.insertMany(t, rows, await this.liveByKey(t, rows)));
  }

  /** The row of a new job: the values of `j` and the defaults of the job table. */
  private rowOf(j: EnqueueInput): NewJob {
    return {
      kind: j.kind,
      payload: j.payload ?? {},
      tenantId: j.tenantId,
      priority: j.priority ?? 0,
      maxAttempts: j.maxAttempts ?? 5,
      dedupeKey: j.dedupeKey === undefined ? null : jobDedupeKey(j.tenantId, j.dedupeKey),
      notify: j.notify ?? null,
      trace: enqueueTrace(j),
      ...(j.runAt ? { runAt: j.runAt } : this.clock ? { runAt: this.clock.date() } : {}),
    };
  }

  /** Inserts the rows of `list` that `known` does not hold, by `<kind>:<dedupe key>`. */
  private async insertMany(db: Db, list: readonly NewJob[], known: Map<string, string>): Promise<string[]> {
    const ids: string[] = [];
    const rows: NewJob[] = [];
    for (const r of list) {
      const key = r.dedupeKey == null ? undefined : `${r.kind}:${r.dedupeKey}`;
      const hit = key === undefined ? undefined : known.get(key);
      if (hit !== undefined) {
        ids.push(hit);
        continue;
      }
      const id = uuidv7();
      if (key !== undefined) known.set(key, id);
      ids.push(id);
      rows.push({ id, ...r });
    }
    for (let at = 0; at < rows.length; at += ENQUEUE_CHUNK) await db.insert(jobs).values(rows.slice(at, at + ENQUEUE_CHUNK));
    return ids;
  }

  /** Takes the dedupe lock of each key of `list` and gives the live job of each key that has one. */
  private async liveByKey(db: Db, list: readonly NewJob[]): Promise<Map<string, string>> {
    const pairs = new Map<string, [string, string]>();
    for (const r of list) if (r.dedupeKey != null) pairs.set(`${r.kind}:${r.dedupeKey}`, [r.kind, r.dedupeKey]);
    const names = sql.join([...pairs.keys()].map((k) => sql`(${k}::text)`), sql`, `);
    await db.execute(sql`select pg_advisory_xact_lock(${DEDUPE_LOCK}, h) from (select distinct hashtext(k) as h from (values ${names}) as v(k) order by h) as s`);
    const wanted = sql.join([...pairs.values()].map(([kind, key]) => sql`(${kind}, ${key})`), sql`, `);
    const live = await db
      .select({ id: jobs.id, kind: jobs.kind, dedupeKey: jobs.dedupeKey })
      .from(jobs)
      .where(and(inArray(jobs.state, LIVE), sql`(${jobs.kind}, ${jobs.dedupeKey}) in (${wanted})`));
    return new Map(live.map((r) => [`${r.kind}:${r.dedupeKey ?? ''}`, r.id]));
  }

  async claim(kinds: string[], owner: string, leaseMs: number, limit: number): Promise<ClaimedJob[]> {
    if (limit < 1) return [];
    const rows = rowsOf<RawJob>(
      await this.db.execute(sql`with picked as materialized (
          select id from ${jobs} where state in ('queued', 'failed') and run_at <= ${this.now()} and ${kindsFilter(kinds)}
          and affinity is null and ${notPaused(sql`kind`)} order by priority desc, run_at limit ${limit} for update skip locked)
        update ${jobs} set state = 'running', lease_owner = ${owner}, lease_until = ${this.leaseEnd(leaseMs)},
          attempts = attempts + 1, updated_at = ${this.now()}
        where id in (select id from picked)
        returning *`),
    );
    return rows.map(claimed).sort((a, b) => b.priority - a.priority || a.runAt.getTime() - b.runAt.getTime());
  }

  /**
   * Claims the job of one wake message. Null when the job is not due, not of `kinds`,
   * of a paused kind, or holds a newer generation: the message is stale. An empty `kinds`
   * claims nothing: a taker with no kind can run no job.
   */
  async claimOne(id: string, generation: number, kinds: string[], owner: string, leaseMs: number): Promise<ClaimedJob | null> {
    if (kinds.length === 0) return null;
    const [row] = rowsOf<RawJob>(
      await this.db.execute(sql`update ${jobs} set state = 'running', lease_owner = ${owner}, lease_until = ${this.leaseEnd(leaseMs)},
          attempts = attempts + 1, updated_at = ${this.now()}
        where id = (select id from ${jobs} where id = ${id} and generation <= ${generation} and state in ('queued', 'failed')
          and run_at <= ${this.now()} and ${kindsFilter(kinds)} and affinity is null and ${notPaused(sql`kind`)} for update skip locked)
        returning *`),
    );
    return row === undefined ? null : claimed(row);
  }

  /**
   * The wake to send again for a message of a kind that the taker does not run. Null when the job
   * no longer waits for a worker, so a wake that nobody needs leaves its lane. The payload gives the lane.
   */
  protected async waitingWake(id: string, generation: number): Promise<Wake | null> {
    const [row] = rowsOf<{ kind: string; generation: number; payload: unknown }>(
      await this.db.execute(sql`select kind, generation, payload from ${jobs} where id = ${id} and generation <= ${generation}
        and state in ('queued', 'failed') and run_at <= ${this.now()} and ${notPaused(sql`kind`)}`),
    );
    return row === undefined ? null : { kind: row.kind, id, generation: Number(row.generation), payload: row.payload };
  }

  /** The guarded change of a running job, in `db`. Throws `queue.job.state` when no running row matches. */
  private async running(db: Db, id: string, owner: string | undefined, action: string, set: Record<string, unknown>): Promise<JobRow> {
    const rows = await db
      .update(jobs)
      .set(set)
      .where(and(eq(jobs.id, id), eq(jobs.state, 'running'), owner === undefined ? undefined : eq(jobs.leaseOwner, owner)))
      .returning();
    const [row] = rows;
    if (!row) throw stateError(id, action);
    return row;
  }

  /**
   * The guarded change of a running job that can end it. A job that ends resumes its `notify`
   * event in the same transaction, and the wakes go out after the commit.
   */
  private async end(id: string, owner: string | undefined, action: string, set: Record<string, unknown>): Promise<void> {
    const wakes = await this.db.transaction(async (tx) => resumeEnded(tx, [await this.running(tx, id, owner, action, set)], this.now()));
    await this.woken(wakes);
  }

  async complete(id: string, owner?: string, result?: string | null): Promise<void> {
    await this.end(id, owner, 'complete', {
      state: 'succeeded',
      leaseOwner: null,
      leaseUntil: null,
      cancelRequestedAt: null,
      result: result === undefined || result === null ? null : sql`${result}::jsonb`,
    });
  }

  async fail(id: string, error: string, retryAt?: Date, owner?: string): Promise<void> {
    const retry = retryAt === undefined ? sql`false` : sql`${jobs.attempts} < ${jobs.maxAttempts}`;
    await this.end(id, owner, 'fail', {
      state: sql`case when ${retry} then 'failed' else 'dead' end`,
      runAt: retryAt === undefined ? sql`${jobs.runAt}` : sql`case when ${retry} then ${retryAt.toISOString()}::timestamptz else ${jobs.runAt} end`,
      generation: sql`case when ${retry} then ${jobs.generation} + 1 else ${jobs.generation} end`,
      lastError: error,
      leaseOwner: null,
      leaseUntil: null,
    });
  }

  /** Returns true when an operator asked to cancel the job. */
  async heartbeat(id: string, leaseMs: number, owner?: string): Promise<boolean> {
    const row = await this.running(this.db, id, owner, 'heartbeat', { leaseUntil: this.leaseEnd(leaseMs) });
    return row.cancelRequestedAt !== null;
  }

  async sweep(policies?: ReadonlyMap<string, LeaseLossPolicy>, onLeaseLost?: LeaseLostHook): Promise<number> {
    const { count, wakes, lost } = await sweepJobs(this.db, this.now(), policies);
    await this.woken(wakes);
    if (onLeaseLost) for (const job of lost) await onLeaseLost(job);
    return count;
  }

  async suspend(id: string, event: string, until: Date | null, owner?: string): Promise<void> {
    const wake = await suspendJob(this.db, id, event, until, owner, this.now());
    if (wake) await this.woken([wake]);
  }

  async resume(event: string): Promise<number> {
    const wakes = await resumeEvent(this.db, event, this.now());
    await this.woken(wakes);
    return wakes.length;
  }

  async stopCancelled(id: string, owner?: string): Promise<void> {
    await this.woken(await stopCancelledJob(this.db, id, owner, this.now()));
  }

  async deadLetters(limit: number): Promise<DeadJob[]> {
    const rows = await this.db.select().from(jobs).where(eq(jobs.state, 'dead')).orderBy(asc(jobs.updatedAt)).limit(limit);
    return rows.map((r) => ({ id: r.id, kind: r.kind, payload: r.payload, tenantId: r.tenantId, attempts: r.attempts, lastError: r.lastError }));
  }

  async stats(): Promise<KindStats[]> {
    const ready = sql`${jobs.state} in ('queued', 'failed') and ${jobs.runAt} <= ${this.now()}`;
    const rows = await this.db
      .select({
        kind: jobs.kind,
        depth: sql<number>`count(*) filter (where ${ready})`.mapWith(Number),
        oldest: sql<number>`coalesce(extract(epoch from ${this.now()} - min(${jobs.runAt}) filter (where ${ready})), 0)`.mapWith(Number),
        dead: sql<number>`count(*) filter (where ${jobs.state} = 'dead')`.mapWith(Number),
      })
      .from(jobs)
      .where(inArray(jobs.state, ['queued', 'failed', 'dead']))
      .groupBy(jobs.kind)
      .orderBy(asc(jobs.kind));
    return rows.map((r) => ({ kind: r.kind, depth: r.depth, oldestAgeSeconds: Math.max(0, r.oldest), dead: r.dead }));
  }

  /** Operator action: moves a dead job back to `queued` with `attempts = 0` and `lease_losses = 0`. */
  async replay(id: string): Promise<void> {
    await this.woken([await replayJob(this.db, id, this.now())]);
  }

  /** Operator action: cancels a queued, failed, waiting or paused job, or asks a running one to stop at its next heartbeat. */
  async cancel(id: string): Promise<CancelOutcome> {
    const { outcome, wakes } = await cancelJob(this.db, id, this.now());
    await this.woken(wakes);
    return outcome;
  }

  /** Operator action: pauses a queued, failed or waiting job. */
  pause(id: string): Promise<void> {
    return pauseJob(this.db, id, this.now());
  }

  /** Operator action: returns a paused job to the state in `paused_from`. */
  async unpause(id: string): Promise<void> {
    const wake = await resumeJob(this.db, id, this.now());
    if (wake) await this.woken([wake]);
  }

  /** Operator action: the claim skips every kind that matches `pattern`, for example `tenant.*`. */
  pauseKind(pattern: string, actorId: string, reason: string): Promise<void> {
    return pauseKind(this.db, pattern, actorId, reason);
  }

  /** Operator action: removes the pause of `pattern`. Returns false when it was not paused. */
  unpauseKind(pattern: string): Promise<boolean> {
    return resumeKind(this.db, pattern);
  }

  /** The kind pauses, oldest first. */
  kindPauses(): Promise<KindPause[]> {
    return kindPauses(this.db);
  }

  /** The row of a job, for tools and tests. */
  async get(id: string): Promise<JobRow | undefined> {
    const [row] = await this.db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
    return row;
  }

  async prune(before: Date, chunk?: number): Promise<number> {
    return runCleanup(this.db, endedJobs(before), chunk);
  }
}

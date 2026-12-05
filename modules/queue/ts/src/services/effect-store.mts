// The storage of the effect ledger and its Postgres form.
import { type Db, uuidv7, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import { effects, jobs } from '../schema.mts';
import { runCleanup, settledEffects } from './cleanup.mts';
import { checkPolicy, type Effect, type EffectPolicy, type EffectState } from './effects.mts';
import { rowsOf, stamp, states } from './sql.mts';

/** The move of a pair to `submitted`. `allowed` lists the states it may leave; a missing row counts as allowed. */
export interface SubmitInput {
  /** The id of a new row. An existing row keeps its id. */
  id: string;
  jobId: string;
  /** The lease owner of the job. The move succeeds only while it holds the lease (fencing). */
  owner: string;
  name: string;
  key: string;
  policy: EffectPolicy;
  payload: Record<string, unknown>;
  allowed: readonly EffectState[];
}

/** The ledger rows of one queue. `PostgresEffectStore` and the store of the fake driver implement it. */
export interface EffectStore {
  /** The row of the pair, or undefined. */
  get(name: string, key: string): Promise<Effect | undefined>;
  /** The row of one effect, or undefined. */
  row(id: string): Promise<Effect | undefined>;
  /** Moves the pair to `submitted` in one statement that checks the job lease. Undefined when nothing changed. */
  submit(input: SubmitInput): Promise<Effect | undefined>;
  /** True while `owner` holds a lease of `jobId` that has not ended. */
  leaseHeld(jobId: string, owner: string): Promise<boolean>;
  /** `submitted` or `uncertain` to `confirmed` with `result` (JSON text). A late result is a fact. */
  confirm(id: string, result: string): Promise<boolean>;
  /** `source` to `failed`. */
  fail(id: string, error: string, source: 'submitted' | 'uncertain'): Promise<boolean>;
  /** `submitted` to `uncertain`. A `reconcile` effect is due for a check at once. */
  uncertain(id: string, error: string): Promise<boolean>;
  /**
   * Claims the `uncertain` effects of policy `reconcile` whose check is due and whose name is in
   * `names`: their `next_check_at` moves `leaseMs` ahead, so a second pass skips them during the check.
   */
  due(limit: number, names: readonly string[], leaseMs: number): Promise<Effect[]>;
  /**
   * Escalates the `uncertain` effects of policy `reconcile` whose check was due before `before` and
   * whose name is not in `names`: no pass of any app has a check for them. Returns the escalated rows.
   */
  orphans(names: readonly string[], before: Date, limit: number): Promise<Effect[]>;
  /** Adds 1 to `checks` of an `uncertain` effect and sets `next_check_at`. Null stops the checks: the effect escalates. */
  checked(id: string, nextCheckAt: Date | null): Promise<boolean>;
  /** The `uncertain` effects that wait for an operator: escalated ones and those of policy `manual`. An `idempotent` one retries by itself. */
  escalated(limit: number): Promise<Effect[]>;
  /** Deletes `confirmed` and `failed` effects settled before `before` whose job is terminal or gone. Returns the count. */
  prune(before: Date, opts?: { chunk?: number }): Promise<number>;
}

type Row = Record<string, unknown>;

function date(v: unknown): Date | null {
  return v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v));
}

/** An `Effect` from a row of `queue_effects` as `db.execute` returns it. */
export function effectOf(r: Row): Effect {
  return {
    id: String(r.id),
    jobId: r.job_id === null || r.job_id === undefined ? null : String(r.job_id),
    name: String(r.name),
    key: String(r.key),
    state: r.state as EffectState,
    policy: checkPolicy(String(r.policy)),
    payload: (r.payload ?? {}) as Record<string, unknown>,
    result: typeof r.result === 'string' ? (JSON.parse(r.result) as unknown) : (r.result ?? null),
    lastError: (r.last_error as string | null) ?? null,
    calls: Number(r.calls),
    checks: Number(r.checks),
    nextCheckAt: date(r.next_check_at),
    holder: (r.holder as string | null) ?? null,
    createdAt: date(r.created_at),
    submittedAt: date(r.submitted_at),
    settledAt: date(r.settled_at),
  };
}

/**
 * The ledger in the table of `queue.effects`, next to the job table. Each change is one guarded
 * statement that names the states it leaves. `now` is the time of the queue driver, so the lease
 * check reads the same clock as the claim.
 */
export class PostgresEffectStore implements EffectStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => SQL = () => sql`now()`,
  ) {}

  /** One row while `owner` holds a lease of job `jobId` that has not ended. Its `id` becomes `job_id`. */
  protected fence(jobId: string, owner: string, now: SQL): SQL {
    return sql`select id from ${jobs} where id = ${jobId} and state = 'running' and lease_owner = ${owner} and lease_until > ${now}`;
  }

  private async many(query: SQL): Promise<Effect[]> {
    return rowsOf<Row>(await this.db.execute(query)).map(effectOf);
  }

  private async one(query: SQL): Promise<Effect | undefined> {
    const [row] = rowsOf<Row>(await this.db.execute(query));
    return row === undefined ? undefined : effectOf(row);
  }

  private async moved(query: SQL): Promise<boolean> {
    return rowsOf<Row>(await this.db.execute(query)).length > 0;
  }

  get(name: string, key: string): Promise<Effect | undefined> {
    return this.one(sql`select * from ${effects} where name = ${name} and key = ${key}`);
  }

  row(id: string): Promise<Effect | undefined> {
    return this.one(sql`select * from ${effects} where id = ${id}`);
  }

  submit(i: SubmitInput): Promise<Effect | undefined> {
    const now = this.now();
    return this.one(sql`with job as (${this.fence(i.jobId, i.owner, now)})
      insert into ${effects} (id, job_id, name, key, state, policy, payload, calls, holder, submitted_at)
      select ${i.id}, job.id, ${i.name}, ${i.key}, 'submitted', ${i.policy}, ${JSON.stringify(i.payload)}::jsonb, 1, ${i.owner}, ${now} from job
      on conflict (name, key) do update set state = 'submitted', job_id = excluded.job_id, policy = excluded.policy,
        payload = excluded.payload, calls = ${effects.calls} + 1, holder = excluded.holder, submitted_at = ${now},
        settled_at = null, next_check_at = null
      where ${effects.state} in (${states(i.allowed)})
      returning *`);
  }

  async leaseHeld(jobId: string, owner: string): Promise<boolean> {
    return this.moved(this.fence(jobId, owner, this.now()));
  }

  confirm(id: string, result: string): Promise<boolean> {
    return this.moved(sql`update ${effects} set state = 'confirmed', result = ${result}::jsonb, settled_at = ${this.now()}, next_check_at = null
      where id = ${id} and state in ('submitted', 'uncertain') returning id`);
  }

  fail(id: string, error: string, source: 'submitted' | 'uncertain'): Promise<boolean> {
    return this.moved(sql`update ${effects} set state = 'failed', last_error = ${error}, settled_at = ${this.now()}, next_check_at = null
      where id = ${id} and state = ${source} returning id`);
  }

  uncertain(id: string, error: string): Promise<boolean> {
    return this.moved(sql`update ${effects} set state = 'uncertain', last_error = ${error},
      next_check_at = case when policy = 'reconcile' then ${this.now()} end
      where id = ${id} and state = 'submitted' returning id`);
  }

  async due(limit: number, names: readonly string[], leaseMs: number): Promise<Effect[]> {
    if (names.length === 0) return [];
    const now = this.now();
    return this.many(sql`with picked as materialized (
        select id from ${effects} where state = 'uncertain' and policy = 'reconcile' and next_check_at <= ${now}
        and name in (${states(names)}) order by next_check_at limit ${limit} for update skip locked)
      update ${effects} set next_check_at = ${now} + ${leaseMs} * interval '1 millisecond'
      where id in (select id from picked)
      returning *`);
  }

  async orphans(names: readonly string[], before: Date, limit: number): Promise<Effect[]> {
    const others = names.length === 0 ? sql`true` : sql`name not in (${states(names)})`;
    return this.many(sql`with picked as materialized (
        select id from ${effects} where state = 'uncertain' and policy = 'reconcile' and next_check_at < ${stamp(before)}
        and ${others} order by next_check_at limit ${limit} for update skip locked)
      update ${effects} set next_check_at = null, checks = checks + 1
      where id in (select id from picked)
      returning *`);
  }

  checked(id: string, nextCheckAt: Date | null): Promise<boolean> {
    return this.moved(sql`update ${effects} set checks = checks + 1, next_check_at = ${stamp(nextCheckAt)}
      where id = ${id} and state = 'uncertain' returning id`);
  }

  escalated(limit: number): Promise<Effect[]> {
    return this.many(sql`select * from ${effects} where state = 'uncertain' and next_check_at is null and policy <> 'idempotent' order by created_at limit ${limit}`);
  }

  async prune(before: Date, opts: WriteOptions & { chunk?: number } = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).prune(before, opts.chunk === undefined ? {} : { chunk: opts.chunk });
    return runCleanup(this.db, settledEffects(before), opts.chunk);
  }
}

/** The intent of an effect (`none` to `reserved`), written in the producer's transaction. */
export interface ReserveInput {
  name: string;
  key: string;
  jobId?: string | null;
  policy?: EffectPolicy;
  payload?: Record<string, unknown>;
}

/**
 * Writes the intent of an effect in `tx`, so it commits or rolls back with the caller's change.
 * An existing pair stays as it is. Returns the id of the row of the pair.
 */
export async function reserveEffect(tx: Db, i: ReserveInput): Promise<string> {
  const policy = checkPolicy(i.policy ?? 'reconcile');
  const [row] = rowsOf<Row>(
    await tx.execute(sql`with put as (
        insert into ${effects} (id, job_id, name, key, state, policy, payload)
        values (${uuidv7()}, ${i.jobId ?? null}, ${i.name}, ${i.key}, 'reserved', ${policy}, ${JSON.stringify(i.payload ?? {})}::jsonb)
        on conflict (name, key) do nothing returning id
      )
      select id from put union all select id from ${effects} where name = ${i.name} and key = ${i.key} limit 1`),
  );
  return String(row?.id);
}

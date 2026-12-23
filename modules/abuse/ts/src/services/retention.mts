// Data retention: policies that delete old rows in batches, run by one leader at a time.
import { type Clock, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { type AnyColumn, getTableColumns, getTableName, type SQL, sql, type Table } from 'drizzle-orm';
import { needPeer, peers } from './peers.mts';

/** The part of a `Db` of `db` that a table policy and the leader lock of `queue` read. */
export interface RetentionDb {
  readonly dialect: string;
  readonly orm: object;
  execute(query: SQL): Promise<unknown>;
  reserve(): Promise<unknown>;
}

const DAY = 86_400_000;

/** The days of a policy. `abuse.retention.days.<name>` of config replaces both forms. */
export type PolicyDays = number | (() => number);

/** A policy on a table: delete the rows whose `column` is older than `days`. */
export interface TablePolicySpec {
  /** The policy name. Default: the physical table name. */
  name?: string;
  table: Table;
  /** The timestamp column, as its TS key (`createdAt`) or the column object. */
  column: string | AnyColumn;
  /** The age in days, or a function that each run and `policies()` read, for example from dynamic config. */
  days: PolicyDays;
  /** A filter that a row must also match, for example `eq(t.status, 'done')`. */
  where?: SQL;
}

/** A policy with its own delete, for example `AUDIT.prune`. */
export interface PrunePolicySpec {
  name: string;
  /** The age in days, or a function that each run and `policies()` read, for example from dynamic config. */
  days: PolicyDays;
  /** Deletes the rows older than `cutoff` and gives the count. */
  prune(cutoff: Date): Promise<number>;
}

export type RetentionPolicySpec = TablePolicySpec | PrunePolicySpec;

/** A registered policy. */
export interface RetentionPolicy {
  readonly name: string;
  /** The age in days, after `abuse.retention.days.<name>` of config. */
  readonly days: number;
  readonly kind: 'table' | 'prune';
}

export interface RetentionRun {
  name: string;
  cutoff: Date;
  deleted: number;
}

export interface RetentionReport {
  /** False when another process held the leader lock, so nothing ran. */
  ran: boolean;
  policies: RetentionRun[];
}

export interface RetentionConfig {
  /** Rows per delete statement. */
  batch: number;
  /** Days by policy name. They replace the days of the policy. */
  days: Record<string, number>;
}

/** The leader lock name of a retention run. */
export const RETENTION_LOCK = 'abuse.retention';

interface Registered extends Omit<RetentionPolicy, 'days'> {
  /** The days now. Throws `abuse.retention.days` for a bad value. */
  days(): number;
  run(cutoff: Date, signal: AbortSignal | undefined): Promise<number>;
}

function checked(name: string, days: number): number {
  if (!Number.isInteger(days) || days < 1) {
    throw new LaunchwrightError('abuse.retention.days', `Retention policy "${name}" needs days as an integer of 1 or more.`, { context: { policy: name, days } });
  }
  return days;
}

const viewOf = (p: Registered): RetentionPolicy => ({ name: p.name, days: p.days(), kind: p.kind });

/**
 * The retention policies of the app. `policy(spec)` registers one. `run()` applies every policy
 * once. `runExclusive()` does the same under leader lock `abuse.retention`; the scheduled job
 * `abuse.retention` calls it.
 */
export class RetentionService {
  private readonly registry = new Map<string, Registered>();

  constructor(
    private readonly deps: { db: RetentionDb; log?: Logger | undefined; clock?: Clock },
    readonly config: RetentionConfig,
  ) {}

  /**
   * Registers a policy. Throws `abuse.retention.duplicate` for a name that exists,
   * `abuse.retention.column` for an unknown column, and `abuse.retention.days` for bad days. It calls
   * a function `days` once for that check.
   */
  policy(spec: RetentionPolicySpec): RetentionPolicy {
    const reg = 'prune' in spec ? this.prunePolicy(spec) : this.tablePolicy(spec);
    if (this.registry.has(reg.name)) {
      throw new LaunchwrightError('abuse.retention.duplicate', `Retention policy "${reg.name}" exists. Give the second policy its own name.`, {
        context: { policy: reg.name },
      });
    }
    this.registry.set(reg.name, reg);
    return viewOf(reg);
  }

  /** Removes a policy. */
  remove(name: string): void {
    this.registry.delete(name);
  }

  has(name: string): boolean {
    return this.registry.has(name);
  }

  /** Every policy with its days now. Throws `abuse.retention.days` when a function gives bad days. */
  policies(): RetentionPolicy[] {
    return [...this.registry.values()].map(viewOf);
  }

  /**
   * Applies every policy once, in registration order. A failed policy throws after the others ran.
   * A policy whose function gives bad days fails and deletes nothing.
   */
  async run(opts: { signal?: AbortSignal } = {}): Promise<RetentionReport> {
    const now = (this.deps.clock ?? systemClock).now();
    const out: RetentionRun[] = [];
    const failed: Array<{ name: string; cause: unknown }> = [];
    for (const p of this.registry.values()) {
      if (opts.signal?.aborted) break;
      try {
        const cutoff = new Date(now - p.days() * DAY);
        const deleted = await p.run(cutoff, opts.signal);
        out.push({ name: p.name, cutoff, deleted });
        this.deps.log?.info('abuse.retention.pruned', { policy: p.name, cutoff: cutoff.toISOString(), deleted });
      } catch (cause) {
        failed.push({ name: p.name, cause });
      }
    }
    if (failed.length > 0) {
      const names = failed.map((f) => f.name);
      throw new LaunchwrightError('abuse.retention.failed', `Retention failed for ${names.join(', ')}: ${String((failed[0]?.cause as Error)?.message ?? failed[0]?.cause)}`, {
        cause: failed[0]?.cause,
        context: { policies: names, done: out.map((r) => r.name) },
      });
    }
    return { ran: true, policies: out };
  }

  /**
   * `run()` under leader lock `abuse.retention` of `queue`. Gives `ran: false` when another process
   * holds it. Throws `abuse.peer.missing` when `@launchwrighthq/queue` is not installed.
   */
  async runExclusive(opts: { signal?: AbortSignal } = {}): Promise<RetentionReport> {
    const lock = needPeer(peers.queue, 'queue').leader(RETENTION_LOCK, this.deps.db);
    if (!(await lock.acquire())) {
      this.deps.log?.info('abuse.retention.skipped', { reason: 'another process holds the leader lock' });
      return { ran: false, policies: [] };
    }
    try {
      return await this.run(opts);
    } finally {
      await lock.release();
    }
  }

  /** The days of a policy, read on each call: config first, then the spec. Checks both once at registration. */
  private daysOf(name: string, days: PolicyDays): () => number {
    const spec = (): number => checked(name, typeof days === 'function' ? days() : days);
    spec();
    const read = Object.hasOwn(this.config.days, name) ? () => checked(name, this.config.days[name] as number) : spec;
    read();
    return read;
  }

  private prunePolicy(spec: PrunePolicySpec): Registered {
    if (typeof spec.name !== 'string' || spec.name === '') throw new LaunchwrightError('abuse.retention.name', 'A prune retention policy needs a name.');
    return { name: spec.name, days: this.daysOf(spec.name, spec.days), kind: 'prune', run: (cutoff) => spec.prune(cutoff) };
  }

  private tablePolicy(spec: TablePolicySpec): Registered {
    const tableName = getTableName(spec.table);
    const name = spec.name ?? tableName;
    const column = typeof spec.column === 'string' ? getTableColumns(spec.table)[spec.column] : spec.column;
    if (column === undefined || (typeof spec.column !== 'string' && getTableName(spec.column.table) !== tableName)) {
      throw new LaunchwrightError('abuse.retention.column', `Retention policy "${name}": table ${tableName} has no column ${typeof spec.column === 'string' ? spec.column : spec.column.name}.`, {
        context: { policy: name, table: tableName },
      });
    }
    const db = this.deps.db;
    const batch = this.config.batch;
    const table = spec.table;
    const extra = spec.where === undefined ? sql`` : sql` and (${spec.where})`;
    return {
      name,
      days: this.daysOf(name, spec.days),
      kind: 'table',
      async run(cutoff, signal) {
        let total = 0;
        for (;;) {
          // (tableoid, ctid) names one row, also in a partitioned table.
          const res = (await db.execute(sql`with gone as (
            delete from ${table} where (tableoid, ctid) in (
              select tableoid, ctid from ${table} where ${column} < ${cutoff.toISOString()}::timestamptz${extra} limit ${batch}
            ) returning 1
          ) select count(*)::int as n from gone`)) as unknown as { rows: Array<{ n: number }> };
          const n = Number(res.rows[0]?.n ?? 0);
          total += n;
          if (n < batch || signal?.aborted) return total;
        }
      },
    };
  }
}

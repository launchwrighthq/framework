// The rollup engine. A project
// registers a source: measures that share one scan and up to four dims. Each run counts the
// trailing hours again, every hour that a late write marked dirty, and backfills a new or changed
// source a few days at a time. A read takes the buckets where they cover the range and counts
// the rest live from the same source.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { and, eq, gte, lt, or, type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import { analyticsDirtyHours as dh, analyticsEvents as ev, analyticsRollupState as st, analyticsStatBuckets as sb } from '../schema/index.mts';

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
/** How far back every run counts again, unless a source sets `trailingHours`. */
export const TRAILING_HOURS = 48;
/** How much history one run backfills, unless a source sets `backfillDays`. */
export const BACKFILL_DAYS = 7;

/** `[from, to)`. */
export interface StatWindow {
  from: Date;
  to: Date;
}

/**
 * One registered source. `rows(db, window)` answers the facts inside `window` as rows of
 * `(tenant_id, hour, measure, d1, d2, d3, d4, value)`; `statRow` builds those columns. The engine
 * sums them. Raise `version` when `rows` changes meaning: the next run counts the whole history
 * again.
 */
export interface RollupSource {
  /** Lower case words joined by `_` or `-`, for example `signups`. Metrics are `<key>.<measure>`. */
  key: string;
  version: number;
  /** The names of `d1` to `d4`, in order. At most four. */
  dims?: readonly string[];
  measures: readonly string[];
  rows(db: Db, window: StatWindow): SQLWrapper;
  /** The earliest fact, where the backfill stops. Null with no fact. */
  first(db: Db): Promise<Date | null>;
  /** Default 48, at least 1. */
  trailingHours?: number;
  /** Default 7, at least 1. */
  backfillDays?: number;
}

export interface RollupReport {
  source: string;
  /** Bucket rows written. */
  rows: number;
  /** True once the backfill reached the first fact. */
  complete: boolean;
  coveredFrom: Date;
  ms: number;
}

/** A read of one measure. `from` is rounded down and `to` up to whole hours. */
export interface StatQuery {
  source: string;
  measure: string;
  tenantId: string;
  from: Date;
  to: Date;
  /** One point per UTC hour or day. Default `day`. */
  grain?: 'hour' | 'day';
  /** Only rows whose dims hold these values, by dim name. */
  where?: Record<string, string>;
  /** One point per value of these dims. Absent: one point per grain. */
  groupBy?: readonly string[];
}

export interface StatPoint {
  at: Date;
  dims: Record<string, string>;
  value: number;
}

const KEY = /^[a-z][a-z0-9_-]{0,62}$/;
const DIMS = ['d1', 'd2', 'd3', 'd4'] as const;

export const floorHour = (at: Date): Date => new Date(Math.floor(at.getTime() / HOUR_MS) * HOUR_MS);
const ceilHour = (at: Date): Date => new Date(Math.ceil(at.getTime() / HOUR_MS) * HOUR_MS);

/**
 * The columns of one source row, for `db.select(statRow({ ... })).from(...)`. `at` is the fact
 * time; the engine keeps its hour. A missing dim is `''`. `value` defaults to 1.
 */
export function statRow(o: { tenantId: SQLWrapper; at: SQLWrapper; measure: string; dims?: ReadonlyArray<SQLWrapper | string>; value?: SQLWrapper | number }) {
  const dims = o.dims ?? [];
  if (dims.length > 4) throw new LaunchwrightError('analytics.stats.dims', `Measure "${o.measure}" has ${dims.length} dims; a source has at most 4.`, { context: { measure: o.measure } });
  const dim = (i: number) => {
    const d = dims[i];
    return d === undefined || typeof d === 'string' ? sql<string>`${d ?? ''}::text` : sql<string>`coalesce((${d})::text, '')`;
  };
  const value = o.value ?? 1;
  return {
    tenant_id: sql<string>`${o.tenantId}`.as('tenant_id'),
    hour: sql<Date>`date_trunc('hour', ${o.at})`.as('hour'),
    measure: sql<string>`${o.measure}::text`.as('measure'),
    d1: dim(0).as('d1'),
    d2: dim(1).as('d2'),
    d3: dim(2).as('d3'),
    d4: dim(3).as('d4'),
    value: (typeof value === 'number' ? sql<number>`${value}::bigint` : sql<number>`(${value})::bigint`).as('value'),
  };
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** Sorted hour starts merged into runs of adjacent hours. */
export function runsOf(hours: readonly number[]): StatWindow[] {
  const runs: StatWindow[] = [];
  for (const h of [...hours].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && last.to.getTime() === h) last.to = new Date(h + HOUR_MS);
    else if (!last || last.to.getTime() < h) runs.push({ from: new Date(h), to: new Date(h + HOUR_MS) });
  }
  return runs;
}

const metricsOf = (source: RollupSource): SQL => sql`starts_with(${sb.metric}, ${`${source.key}.`})`;
const inWindows = (column: SQLWrapper, windows: readonly StatWindow[]): SQL => or(...windows.map((w) => and(gte(column as never, w.from), lt(column as never, w.to)))) as SQL;

/** The engine of the app (token `STATS`). */
export class RollupEngine {
  private readonly all = new Map<string, RollupSource>();

  constructor(
    private readonly db: Db,
    private readonly clock: Clock = systemClock,
  ) {}

  /** Adds a source. Throws `analytics.stats.source` for a bad key, a duplicate or more than 4 dims. */
  register(source: RollupSource): RollupSource {
    const bad = (reason: string) => new LaunchwrightError('analytics.stats.source', `Rollup source "${source.key}": ${reason}.`, { context: { source: source.key } });
    if (!KEY.test(source.key)) throw bad('the key is lower case letters, digits, "_" and "-"');
    if (this.all.has(source.key)) throw bad('it is registered already');
    if ((source.dims?.length ?? 0) > 4) throw bad('it has more than 4 dims');
    if (source.measures.length === 0) throw bad('it has no measure');
    if (!Number.isInteger(source.version)) throw bad('the version is not an integer');
    this.all.set(source.key, source);
    return source;
  }

  sources(): RollupSource[] {
    return [...this.all.values()];
  }

  source(key: string): RollupSource {
    const s = this.all.get(key);
    if (s === undefined) throw new LaunchwrightError('analytics.stats.unknown', `No rollup source "${key}". Register it first.`, { context: { source: key } });
    return s;
  }

  private trailing(source: RollupSource): number {
    return Math.max(1, source.trailingHours ?? TRAILING_HOURS);
  }

  /**
   * Marks the hours of `moments` dirty for `source`: each run counts them again until `untilMs`
   * from now has passed. An hour inside the trailing window needs no mark and gets none. Call it
   * from a write that changes an old fact, such as a refund of last month, in its transaction.
   */
  async markDirty(sourceKey: string, moments: ReadonlyArray<Date | null>, opts: { untilMs?: number; db?: Db } & WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).markDirty(sourceKey, moments, { ...opts, tx: undefined });
    const source = this.source(sourceKey);
    const now = this.clock.date();
    const edge = now.getTime() - (this.trailing(source) - 1) * HOUR_MS;
    const hours = [...new Set(moments.filter((at): at is Date => at !== null && at.getTime() < edge).map((at) => floorHour(at).getTime()))];
    if (hours.length === 0) return 0;
    const until = new Date(now.getTime() + (opts.untilMs ?? 0));
    await (opts.db ?? this.db)
      .insert(dh)
      .values(hours.map((h) => ({ source: source.key, hour: new Date(h), until, markedAt: now })))
      .onConflictDoUpdate({
        target: [dh.source, dh.hour],
        // A mark written again stays fresh: its `marked_at` always moves forward, so it never equals the value a run read.
        set: { until: sql`greatest(${dh.until}, excluded.until)`, markedAt: sql`greatest(excluded.marked_at, ${dh.markedAt} + interval '1 microsecond')` },
      });
    return hours.length;
  }

  /** Makes the buckets of `windows` what the source answers now. Gives the rows written. */
  private async recount(tx: Db, source: RollupSource, windows: readonly StatWindow[]): Promise<number> {
    if (windows.length === 0) return 0;
    await tx.delete(sb).where(and(metricsOf(source), inWindows(sb.hour, windows.map((w) => ({ from: floorHour(w.from), to: ceilHour(w.to) })))));
    const counted = sql.join(
      windows.map((w) => sql`(${source.rows(tx, w)})`),
      sql` union all `,
    );
    const result = await tx.execute(sql`
      insert into ${sb} (tenant_id, metric, hour, d1, d2, d3, d4, value)
      select src.tenant_id::uuid, ${`${source.key}.`} || src.measure, src.hour, src.d1, src.d2, src.d3, src.d4, sum(src.value)::bigint
      from (${counted}) as src
      group by 1, 2, 3, 4, 5, 6, 7
      having sum(src.value) <> 0
      returning 1`);
    return rowsOf(result).length;
  }

  /**
   * One run for one source, in one transaction, so a read never meets a bucket newer than the
   * coverage it reads. A version change deletes the buckets of the source first.
   */
  async run(sourceKey: string, opts: WriteOptions = {}): Promise<RollupReport> {
    if (opts.tx) return withTx(this, opts.tx).run(sourceKey);
    const source = this.source(sourceKey);
    const now = this.clock.date();
    const started = this.clock.now();
    return this.db.transaction(async (tx) => {
      const [state] = await tx.select().from(st).where(eq(st.source, source.key));
      const current = state !== undefined && state.version === source.version ? state : null;
      if (current === null) await tx.delete(sb).where(metricsOf(source));
      const trail = new Date(floorHour(now).getTime() - this.trailing(source) * HOUR_MS);
      const recountFrom = current !== null && current.coveredTo < trail ? floorHour(current.coveredTo) : trail;
      let rows = await this.recount(tx, source, [{ from: recountFrom, to: now }]);
      let coveredFrom = current !== null && current.coveredFrom < recountFrom ? current.coveredFrom : recountFrom;

      // A fresh mark has a `marked_at` that no run read yet. A mark inside the window above was just counted.
      const marks = rowsOf<{ hour: string | Date; marked_at: string }>(
        await tx.execute(
          sql`select ${dh.hour} as hour, ${dh.markedAt}::text as marked_at from ${dh} where ${dh.source} = ${source.key} and ${dh.countedMark} is distinct from ${dh.markedAt}`,
        ),
      );
      const late = marks.map((m) => new Date(m.hour).getTime()).filter((h) => h < recountFrom.getTime() && h >= coveredFrom.getTime());
      rows += await this.recount(tx, source, runsOf(late));

      let complete = current?.complete ?? false;
      if (!complete) {
        const first = await source.first(tx);
        const floor = first === null ? coveredFrom : floorHour(first);
        const stepFrom = new Date(Math.max(floor.getTime(), coveredFrom.getTime() - Math.max(1, source.backfillDays ?? BACKFILL_DAYS) * DAY_MS));
        if (stepFrom < coveredFrom) {
          rows += await this.recount(tx, source, [{ from: stepFrom, to: coveredFrom }]);
          coveredFrom = stepFrom;
        }
        complete = coveredFrom <= floor;
      }

      for (const m of marks) {
        await tx
          .update(dh)
          .set({ countedMark: sql`${dh.markedAt}` })
          .where(and(eq(dh.source, source.key), eq(dh.hour, new Date(m.hour)), sql`${dh.markedAt} = ${m.marked_at}::timestamptz`));
      }
      // A counted mark past its `until` is forgotten. A mark written since keeps a later `marked_at` and stays.
      await tx.delete(dh).where(and(eq(dh.source, source.key), sql`${dh.until} <= ${now}`, sql`${dh.countedMark} is not distinct from ${dh.markedAt}`));

      const ms = this.clock.now() - started;
      const values = { version: source.version, coveredFrom, coveredTo: now, complete, lastRunAt: now, lastRows: rows, lastMs: ms };
      await tx
        .insert(st)
        .values({ source: source.key, ...values })
        .onConflictDoUpdate({ target: st.source, set: values });
      return { source: source.key, rows, complete, coveredFrom, ms };
    });
  }

  /** One run of every source, in registration order. A failed source does not stop the others; the call then throws `analytics.stats.failed`. */
  async runAll(): Promise<RollupReport[]> {
    const reports: RollupReport[] = [];
    const failed: Array<{ source: string; cause: unknown }> = [];
    for (const s of this.all.values()) {
      try {
        reports.push(await this.run(s.key));
      } catch (cause) {
        failed.push({ source: s.key, cause });
      }
    }
    if (failed.length > 0) {
      throw new LaunchwrightError('analytics.stats.failed', `Rollup sources failed: ${failed.map((f) => f.source).join(', ')}.`, {
        cause: failed[0]?.cause,
        context: { sources: failed.map((f) => f.source) },
      });
    }
    return reports;
  }

  /** The points of one measure: the buckets where the last run covers the range, the rest counted live. */
  async read(q: StatQuery): Promise<StatPoint[]> {
    const source = this.source(q.source);
    if (!source.measures.includes(q.measure)) {
      throw new LaunchwrightError('analytics.stats.measure', `Rollup source "${source.key}" has no measure "${q.measure}".`, { context: { source: source.key, measure: q.measure } });
    }
    const names = source.dims ?? [];
    const column = (name: string): (typeof DIMS)[number] => {
      const i = names.indexOf(name);
      if (i < 0) throw new LaunchwrightError('analytics.stats.dim', `Rollup source "${source.key}" has no dim "${name}".`, { context: { source: source.key, dim: name } });
      return DIMS[i] as (typeof DIMS)[number];
    };
    const where = Object.entries(q.where ?? {}).map(([name, value]) => ({ column: column(name), value }));
    const groupBy = (q.groupBy ?? []).map((name) => ({ name, column: column(name) }));
    const from = floorHour(q.from);
    const to = ceilHour(q.to);
    const [state] = await this.db.select().from(st).where(eq(st.source, source.key));
    const covered = state !== undefined && state.version === source.version ? { from: state.coveredFrom, to: state.coveredTo } : null;

    type Row = { hour: string | Date; d1: string; d2: string; d3: string; d4: string; value: string | number };
    const rows: Row[] = [];
    const inside = covered === null ? null : { from: new Date(Math.max(from.getTime(), covered.from.getTime())), to: new Date(Math.min(to.getTime(), covered.to.getTime())) };
    const live: StatWindow[] = [];
    if (inside === null || inside.from >= inside.to) live.push({ from, to });
    else {
      const filter = where.map((w) => sql` and ${sql.identifier(w.column)} = ${w.value}`);
      rows.push(
        ...rowsOf<Row>(
          await this.db.execute(
            sql`select hour, d1, d2, d3, d4, value from ${sb} where tenant_id = ${q.tenantId} and metric = ${`${source.key}.${q.measure}`} and hour >= ${inside.from} and hour < ${inside.to}${sql.join(filter, sql``)}`,
          ),
        ),
      );
      if (from < inside.from) live.push({ from, to: inside.from });
      if (inside.to < to) live.push({ from: inside.to, to });
    }
    for (const w of live) {
      const filter = where.map((x) => sql` and src.${sql.identifier(x.column)} = ${x.value}`);
      rows.push(
        ...rowsOf<Row>(
          await this.db.execute(
            sql`select src.hour, src.d1, src.d2, src.d3, src.d4, sum(src.value)::bigint as value from (${source.rows(this.db, w)}) as src where src.tenant_id::text = ${q.tenantId} and src.measure = ${q.measure}${sql.join(filter, sql``)} group by 1, 2, 3, 4, 5`,
          ),
        ),
      );
    }

    const step = (q.grain ?? 'day') === 'hour' ? HOUR_MS : DAY_MS;
    const points = new Map<string, StatPoint>();
    for (const r of rows) {
      const at = new Date(Math.floor(new Date(r.hour).getTime() / step) * step);
      const dims = Object.fromEntries(groupBy.map((g) => [g.name, r[g.column]]));
      const key = `${at.getTime()}|${JSON.stringify(dims)}`;
      const p = points.get(key) ?? { at, dims, value: 0 };
      p.value += Number(r.value);
      points.set(key, p);
    }
    return [...points.values()].sort((a, b) => a.at.getTime() - b.at.getTime() || JSON.stringify(a.dims).localeCompare(JSON.stringify(b.dims)));
  }
}

/**
 * A ready source over `analytics_events`: measure `events` counts the events of each name in
 * `names` (every name when absent), with the event name as dim `name`.
 */
export function eventsSource(key: string, opts: { names?: readonly string[]; version?: number } = {}): RollupSource {
  const named = opts.names === undefined ? sql`` : sql` and ${ev.name} in (${sql.join(opts.names.map((n) => sql`${n}`), sql`, `)})`;
  return {
    key,
    version: opts.version ?? 1,
    dims: ['name'],
    measures: ['events'],
    rows: (_db, w) =>
      sql`select ${ev.tenantId} as tenant_id, date_trunc('hour', ${ev.at}) as hour, 'events'::text as measure, ${ev.name}::text as d1, ''::text as d2, ''::text as d3, ''::text as d4, 1::bigint as value from ${ev} where ${ev.at} >= ${w.from} and ${ev.at} < ${w.to}${named}`,
    first: async (db) => {
      const found = rowsOf<{ first: string | Date | null }>(await db.execute(sql`select min(${ev.at}) as first from ${ev} where true${named}`));
      const first = found[0]?.first ?? null;
      return first === null ? null : new Date(first);
    },
  };
}

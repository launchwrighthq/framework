// Stored answers for figures that no bucket can hold: a state now, or a top list.
// A snapshot registers a key, its
// ranges, a cadence and the read that computes it. The refresh job computes the due ones, and a
// route reads one row.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { analyticsSnapshots as ss } from '../schema/index.mts';

/** A stored value older than this many cadences is not served: the job has stopped. */
export const STALE_CADENCES = 3;

export interface SnapshotSpec<R extends string = string, V = unknown> {
  key: string;
  ranges: readonly R[];
  everyMs: number;
  /** The cadence of one range, where it is not `everyMs`. */
  everyMsFor?(range: R): number;
  /** The figure for `range` as of `now`, as a JSON value. A `Date` comes back as its ISO text. */
  compute(range: R, now: Date): Promise<V>;
}

export interface Snapshot<V> {
  value: V;
  computedAt: Date;
}

/** The snapshots of the app (token `SNAPSHOTS`). */
export class SnapshotStore {
  private readonly specs = new Map<string, SnapshotSpec>();

  constructor(
    private readonly db: Db,
    private readonly clock: Clock = systemClock,
  ) {}

  /** Adds a snapshot. A key registers once (`analytics.snapshot.duplicate`). */
  register<R extends string, V>(spec: SnapshotSpec<R, V>): SnapshotSpec<R, V> {
    if (this.specs.has(spec.key)) {
      throw new LaunchwrightError('analytics.snapshot.duplicate', `Snapshot "${spec.key}" is registered already.`, { context: { key: spec.key } });
    }
    this.specs.set(spec.key, spec as unknown as SnapshotSpec);
    return spec;
  }

  private cadence(spec: SnapshotSpec, range: string): number {
    return spec.everyMsFor?.(range) ?? spec.everyMs;
  }

  private spec(key: string): SnapshotSpec {
    const spec = this.specs.get(key);
    if (spec === undefined) throw new LaunchwrightError('analytics.snapshot.unknown', `No snapshot "${key}". Register it first.`, { context: { key } });
    return spec;
  }

  /** The stored value of `key` for `range`, or null when none is younger than three cadences. */
  async read<V>(key: string, range: string): Promise<Snapshot<V> | null> {
    const spec = this.spec(key);
    const oldest = new Date(this.clock.now() - STALE_CADENCES * this.cadence(spec, range));
    const [row] = await this.db
      .select({ value: ss.value, computedAt: ss.computedAt })
      .from(ss)
      .where(and(eq(ss.key, key), eq(ss.range, range), sql`${ss.computedAt} >= ${oldest}`));
    return row === undefined ? null : { value: row.value as V, computedAt: row.computedAt };
  }

  /** Stores a value. A value computed earlier than the stored one leaves it, so two processes may race. */
  private async store(key: string, range: string, value: unknown, computedAt: Date): Promise<void> {
    await this.db
      .insert(ss)
      .values({ key, range, computedAt, value })
      .onConflictDoUpdate({ target: [ss.key, ss.range], set: { computedAt, value: sql`excluded.value` }, setWhere: sql`excluded.computed_at >= ${ss.computedAt}` });
  }

  /** The stored value, or one computed now and stored for the next read. */
  async get<V>(key: string, range: string): Promise<Snapshot<V>> {
    const stored = await this.read<V>(key, range);
    if (stored !== null) return stored;
    const computedAt = this.clock.date();
    const value = await this.spec(key).compute(range, computedAt);
    await this.store(key, range, value, computedAt);
    // Through JSON, so a live answer has the shape of a stored one.
    return { value: JSON.parse(JSON.stringify(value)) as V, computedAt };
  }

  /**
   * Computes every due snapshot, the oldest first, until `budgetMs` is spent. One failure does not
   * stop the others; the call then throws `analytics.snapshot.failed` with each key and range.
   * Gives the number computed.
   */
  async refresh(budgetMs = 180_000): Promise<number> {
    const specs = [...this.specs.values()];
    if (specs.length === 0) return 0;
    const started = this.clock.now();
    const rows = await this.db
      .select({ key: ss.key, range: ss.range, computedAt: ss.computedAt })
      .from(ss)
      .where(inArray(ss.key, specs.map((s) => s.key)));
    const last = new Map(rows.map((r) => [`${r.key}\u0000${r.range}`, r.computedAt.getTime()]));
    const due = specs
      .flatMap((spec) => spec.ranges.map((range) => ({ spec, range, at: last.get(`${spec.key}\u0000${range}`) ?? 0 })))
      .filter(({ spec, range, at }) => started - at >= this.cadence(spec, range))
      .sort((a, b) => a.at - b.at);
    const failed: string[] = [];
    let first: unknown;
    let computed = 0;
    for (const { spec, range } of due) {
      if (this.clock.now() - started >= budgetMs) break;
      try {
        const computedAt = this.clock.date();
        await this.store(spec.key, range, await spec.compute(range, computedAt), computedAt);
        computed++;
      } catch (cause) {
        first ??= cause;
        failed.push(`${spec.key} ${range}`);
      }
    }
    if (failed.length > 0) {
      throw new LaunchwrightError('analytics.snapshot.failed', `Snapshots failed: ${failed.join(', ')}.`, { cause: first, context: { failed } });
    }
    return computed;
  }
}

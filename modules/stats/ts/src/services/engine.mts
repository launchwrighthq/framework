// The rollup engine (token `STATS`): the registered sources, their runs, the marks of late writes,
// the reads through the storage driver and the status.
import { acrossTenants, type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { ReadContext, StatsDriver } from '../drivers/stats/contract.mts';
import { statsMarks } from '../schema/index.mts';
import { floorHour, HOUR_MS, type PeopleAnswer, type PeopleQuery, type ReadAnswer, type ReadQuery, type SourceKind, type StatSource } from './types.mts';
import { type RunReport, runSource } from './engine-run.mts';
import { type DimWarning, fingerprintOf, isCurrent, readState, type StateRow, type TriggerState, triggerStateOf } from './engine-state.mts';

export type { RunReport } from './engine-run.mts';
export type { TriggerState } from './engine-state.mts';

/** Each projection and each stored row holds its tenant, and each read names one. */
const ACROSS = 'a rollup counts the rows of every tenant, each under its own tenant';

/** A read plans again when a run lands during it, this many times at most. */
const READ_REPLANS = 3;

export interface StatsEngineDeps {
  db: Db;
  clock?: Clock;
  /** The storage driver of a name. Throws for an unknown name. */
  driver(name: string): StatsDriver;
  /** Config `stats.driver`: the driver of a declared rollup that names none. */
  defaultDriver: string;
  /** Config `stats.maxDimValues`. */
  maxDimValues: number;
}

export interface SourceStatus {
  key: string;
  kind: SourceKind;
  driver: string;
  lastRunAt: Date | null;
  rows: number;
  ms: number;
  complete: boolean;
  coveredFrom: Date | null;
  trigger: TriggerState;
  warnings: DimWarning[];
  /** The rows the driver stores for the source. */
  held: number;
}

export class StatsEngine {
  private readonly all = new Map<string, StatSource>();
  private readonly db: Db;
  private readonly clock: Clock;

  constructor(private readonly deps: StatsEngineDeps) {
    this.db = deps.db;
    this.clock = deps.clock ?? systemClock;
  }

  /** Adds a source. Throws `stats.source.duplicate` for a key that is registered already, and the driver lookup's error for an unknown driver. */
  register<S extends StatSource<any, any, any>>(source: S): S {
    if (this.all.has(source.key)) {
      throw new LaunchwrightError('stats.source.duplicate', `Stats source "${source.key}" is registered already.`, { context: { source: source.key } });
    }
    if (source.kind === 'custom' && source.driver !== null && source.driver !== 'postgres') {
      throw new LaunchwrightError('stats.source.driver', `Source "${source.key}" names driver "${source.driver}". A custom source runs Postgres SQL, so its driver is "postgres".`, {
        context: { source: source.key, driver: source.driver },
      });
    }
    this.driverOf(source);
    this.all.set(source.key, source);
    return source;
  }

  sources(): StatSource[] {
    return [...this.all.values()];
  }

  /** Throws `stats.source.unknown` for a key that no source has. */
  source(key: string): StatSource {
    const found = this.all.get(key);
    if (found === undefined) throw new LaunchwrightError('stats.source.unknown', `No stats source "${key}". Register it first.`, { context: { source: key } });
    return found;
  }

  /** A custom source runs Postgres SQL, so it always uses `postgres`. */
  driverName(source: StatSource): string {
    return source.kind === 'custom' ? 'postgres' : (source.driver ?? this.deps.defaultDriver);
  }

  driverOf(source: StatSource): StatsDriver {
    return this.deps.driver(this.driverName(source));
  }

  /**
   * One run of one source, in one transaction. Throws `stats.trigger.missing` or
   * `stats.trigger.stale` for a declared rollup whose trigger is not current.
   */
  async run(key: string, opts: WriteOptions = {}): Promise<RunReport> {
    if (opts.tx !== undefined) return withTx(this, opts.tx).run(key);
    const source = this.source(key);
    const env = { clock: this.clock, driver: this.driverOf(source), maxDimValues: this.deps.maxDimValues };
    return acrossTenants(ACROSS, () => this.db.transaction((tx) => runSource(env, tx, source)));
  }

  /** One run of every source, in registration order. A failed source does not stop the others; the call then throws `stats.run.failed`. */
  async runAll(): Promise<RunReport[]> {
    const reports: RunReport[] = [];
    const failed: Array<{ source: string; cause: unknown }> = [];
    for (const s of this.all.values()) {
      try {
        reports.push(await this.run(s.key));
      } catch (cause) {
        failed.push({ source: s.key, cause });
      }
    }
    if (failed.length > 0) {
      throw new LaunchwrightError('stats.run.failed', `Stats sources failed: ${failed.map((f) => f.source).join(', ')}.`, {
        cause: failed[0]?.cause,
        context: { sources: failed.map((f) => f.source) },
      });
    }
    return reports;
  }

  /**
   * Marks the UTC hours of `moments` for `key`: each run counts them again until `untilMs` from now
   * has passed. An hour that a trigger would not mark gets no mark. Gives the marks inserted.
   */
  async markDirty(key: string, moments: ReadonlyArray<Date | null>, opts: { untilMs?: number } & WriteOptions = {}): Promise<number> {
    const source = this.source(key);
    const now = this.clock.date();
    const edge = floorHour(now).getTime() - (source.trailingHours - 1) * HOUR_MS;
    const hours = [...new Set(moments.flatMap((at) => (at === null || floorHour(at).getTime() >= edge ? [] : [floorHour(at).getTime()])))];
    if (hours.length === 0) return 0;
    const until = new Date(now.getTime() + (opts.untilMs ?? 0));
    await (opts.tx ?? this.db).insert(statsMarks).values(hours.map((h) => ({ source: source.key, hour: new Date(h), until })));
    return hours.length;
  }

  /** The answer of `q`. Throws `stats.source.unknown` for an unregistered source and `stats.read.moving` when runs keep landing during the read. */
  async read<M extends string, D extends string>(source: StatSource<M, D, any> | string, q: ReadQuery<M, D>): Promise<ReadAnswer<M, D>> {
    const s = this.resolve(source);
    const driver = this.driverOf(s);
    return (await acrossTenants(ACROSS, () => this.steady(s, (ctx) => driver.read(ctx, s, q)))) as unknown as ReadAnswer<M, D>;
  }

  /** The distinct people of `q`. Throws as `read` does. */
  async people<F extends string, D extends string>(source: StatSource<any, D, F> | string, q: PeopleQuery<F, D>): Promise<PeopleAnswer<F, D>> {
    const s = this.resolve(source);
    const driver = this.driverOf(s);
    return (await acrossTenants(ACROSS, () => this.steady(s, (ctx) => driver.people(ctx, s, q)))) as unknown as PeopleAnswer<F, D>;
  }

  triggerState(source: StatSource): Promise<TriggerState> {
    return triggerStateOf(this.db, source);
  }

  /** One status per registered source, in registration order. */
  async status(): Promise<SourceStatus[]> {
    const out: SourceStatus[] = [];
    for (const source of this.all.values()) out.push(await this.statusOf(source));
    return out;
  }

  private async statusOf(source: StatSource): Promise<SourceStatus> {
    const stored = await readState(this.db, source.key);
    const current = isCurrent(stored, source, await fingerprintOf(source)) ? stored : null;
    return {
      key: source.key,
      kind: source.kind,
      driver: this.driverName(source),
      lastRunAt: stored?.lastRunAt ?? null,
      rows: stored?.lastRows ?? 0,
      ms: stored?.lastMs ?? 0,
      complete: current?.complete ?? false,
      coveredFrom: current?.coveredFrom ?? null,
      trigger: await this.triggerState(source),
      warnings: stored?.warnings ?? [],
      held: (await this.driverOf(source).held(this.db, source)).rows,
    };
  }

  private resolve(source: StatSource | string): StatSource {
    return this.source(typeof source === 'string' ? source : source.key);
  }

  /** The stored state row of `source`. A read compares its `lastRunAt` before and after the driver call. */
  private stateOf(source: StatSource): Promise<StateRow | null> {
    return readState(this.db, source.key);
  }

  /** Runs `ask` on the coverage of the state; plans again when a run landed in between. */
  private async steady<T extends { asOf: Date }>(source: StatSource, ask: (ctx: ReadContext) => Promise<T>): Promise<T> {
    for (let plan = 0; plan <= READ_REPLANS; plan++) {
      const stored = await this.stateOf(source);
      const current = isCurrent(stored, source, await fingerprintOf(source)) ? stored : null;
      const ctx: ReadContext = {
        db: this.db,
        covered: current === null ? null : { from: current.coveredFrom, to: current.coveredTo },
        live: (window) => source.rows(this.db, window),
        livePeople: (window) => source.peopleRows(this.db, window),
      };
      const answer = await ask(ctx);
      const after = await this.stateOf(source);
      if (after?.lastRunAt.getTime() !== stored?.lastRunAt.getTime()) continue;
      // A late change to a stored hour shows only after the next run, so stored rows are exact up to the last run.
      if (ctx.covered !== null && answer.asOf > ctx.covered.to) answer.asOf = ctx.covered.to;
      return answer;
    }
    throw new LaunchwrightError('stats.read.moving', `A run of "${source.key}" landed during each of ${READ_REPLANS + 1} reads. Read again later.`, {
      context: { source: source.key },
    });
  }
}

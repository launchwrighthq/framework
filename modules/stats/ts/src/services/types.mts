// The shared shapes of the stats module: a source as the engine sees it, the read and people
// queries, and their answers. A declared rollup (`rollupOf`) and a custom source (`defineSource`)
// both compile to a `StatSource`.
import type { Db } from '@launchwrighthq/db';
import type { SQLWrapper } from 'drizzle-orm';

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** `[from, to)`. */
export interface StatWindow {
  from: Date;
  to: Date;
}

export type SourceKind = 'declared' | 'custom';

/**
 * The trigger SQL of a declared rollup on its table. `hash` is the first 12 hex characters of the
 * sha256 of `install`. The comment of each function in `functions` is `stats:<key>:<hash>`.
 */
export interface TriggerSql {
  hash: string;
  functions: readonly string[];
  /** Creates or replaces the functions and triggers. */
  install: string;
  /** Drops the triggers and functions. */
  drop: string;
}

/**
 * One source as the engine runs it.
 *
 * `rows` answers the projected rows of `window` as a query with the columns
 * `(tenant_id uuid, hour timestamptz, key text, measure text, d1..d4 text, value bigint)`: one row
 * per counted source row and measure, `key` the primary key as text (`''` for a custom source,
 * whose rows may be sums already). `peopleRows` answers `(tenant_id, fact, subject, d1, d2, at)`.
 */
export interface StatSource<M extends string = string, D extends string = string, F extends string = string> {
  readonly key: string;
  readonly kind: SourceKind;
  /** The hash of the generated SQL for a declared rollup; the `version` number as text for a custom source. */
  readonly version: string;
  readonly dims: readonly D[];
  readonly measures: readonly M[];
  readonly facts: readonly F[];
  /** The dims of each fact, at most 2, in `d1`, `d2` order. */
  readonly factDims: Readonly<Record<string, readonly D[]>>;
  readonly trailingHours: number;
  readonly backfillDays: number;
  readonly retainedDays: number | null;
  /** The storage driver. Null: config `stats.driver`. A custom source is always `postgres`. */
  readonly driver: string | null;
  rows(db: Db, window: StatWindow): SQLWrapper;
  peopleRows(db: Db, window: StatWindow): SQLWrapper | null;
  first(db: Db): Promise<Date | null>;
  fingerprint?(): Promise<string>;
  /** The hours that writes in `[since, until)` moved, as a query answering `hour`. */
  touched?(db: Db, since: Date, until: Date): SQLWrapper;
  /** The trigger SQL of a declared rollup, with the physical names of `db`. Null for a custom source. */
  triggerSql(db: Db): TriggerSql | null;
}

export type Grain = 'total' | 'hour' | 'day';

/** A read of one source. `from` is rounded down and `to` up to whole hours. */
export interface ReadQuery<M extends string = string, D extends string = string> {
  tenantId: string;
  measures: readonly M[];
  from: Date;
  to: Date;
  /** `'previous'`: the window of the same length that ends at `from`. */
  compare?: 'previous' | StatWindow;
  /** Default `'total'`. A series has one row per UTC hour or day of the window, with `at`. */
  grain?: Grain;
  groupBy?: readonly D[];
  where?: Partial<Record<D, string>>;
}

/** One answer row: the group dims, the summed measures and, in a series, `at`. */
export type ReadRow<M extends string = string, D extends string = string> = { at?: Date } & { [K in D]?: string } & { [K in M]: number };

export interface ReadAnswer<M extends string = string, D extends string = string> {
  /** The moment up to which the answer is exact. */
  asOf: Date;
  current: Array<ReadRow<M, D>>;
  previous?: Array<ReadRow<M, D>>;
}

/** A count of distinct subjects. `from` and `to` are UTC midnights. */
export interface PeopleQuery<F extends string = string, D extends string = string> {
  tenantId: string;
  facts: readonly F[];
  from: Date;
  to: Date;
  compare?: 'previous' | StatWindow;
  groupBy?: readonly D[];
}

export type PeopleRow<F extends string = string, D extends string = string> = { [K in D]?: string } & { [K in F]: number };

export interface PeopleAnswer<F extends string = string, D extends string = string> {
  asOf: Date;
  current: Array<PeopleRow<F, D>>;
  previous?: Array<PeopleRow<F, D>>;
}

/** The two windows of a query: the current one and, with `compare`, the previous one. */
export function windowsOf(q: { from: Date; to: Date; compare?: 'previous' | StatWindow }): { current: StatWindow; previous: StatWindow | null } {
  const current = { from: q.from, to: q.to };
  if (q.compare === undefined) return { current, previous: null };
  if (q.compare === 'previous') {
    const span = q.to.getTime() - q.from.getTime();
    return { current, previous: { from: new Date(q.from.getTime() - span), to: q.from } };
  }
  return { current, previous: q.compare };
}

export const floorHour = (at: Date): Date => new Date(Math.floor(at.getTime() / HOUR_MS) * HOUR_MS);
export const ceilHour = (at: Date): Date => new Date(Math.ceil(at.getTime() / HOUR_MS) * HOUR_MS);
export const floorDay = (at: Date): Date => new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);

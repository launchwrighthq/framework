// A custom source: hand-written projection SQL, for a join, a cohort or a fact that another table
// dates. Its SQL is Postgres SQL, so it always runs on the `postgres` driver.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import type { StatSource, StatWindow } from '../types.mts';
import { SOURCE_KEY } from './declare.mts';
import { dimText, utcHour } from './projection.mts';

export interface CustomFact<D extends string> {
  /** At most 2 dims of the source, in `d1`, `d2` order. */
  dims?: readonly D[];
  /** Rows of `(tenant_id, fact, subject, d1, d2, at)`, built with `personRow`. */
  rows(db: Db, window: StatWindow): SQLWrapper;
}

export interface CustomSourceDef<M extends string, D extends string, F extends string> {
  key: string;
  /** Raise it when `rows` changes meaning: the next run counts the whole history again. */
  version: number;
  /** The names of `d1` to `d4`, in order. At most 4. */
  dims?: readonly D[];
  measures: readonly M[];
  /** Rows of the projection columns, built with `statRow`. */
  rows(db: Db, window: StatWindow): SQLWrapper;
  first(db: Db): Promise<Date | null>;
  touched?(db: Db, since: Date, until: Date): SQLWrapper;
  fingerprint?(): Promise<string>;
  retainedDays?: number;
  /** Default 48. */
  trailingHours?: number;
  /** Default 7. */
  backfillDays?: number;
  people?: Record<F, CustomFact<NoInfer<D>>>;
  /** Only `postgres`. */
  driver?: string;
}

function invalid(key: string, reason: string): LaunchwrightError {
  return new LaunchwrightError('stats.source.invalid', `Source "${key}": ${reason}.`, { context: { source: key, reason } });
}

function positive(key: string, name: string, value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) throw invalid(key, `${name} is ${value}; it is a whole number of 1 or more`);
  return value;
}

function checkSource(def: CustomSourceDef<string, string, string>): void {
  const key = def.key;
  if (!SOURCE_KEY.test(key)) throw invalid(key, 'the key is lower case letters, digits, "_" and "-", and starts with a letter');
  if (!Number.isInteger(def.version) || def.version < 0) throw invalid(key, `the version is ${def.version}; it is a whole number of 0 or more`);
  const dims = def.dims ?? [];
  if (dims.length > 4) throw invalid(key, `it has ${dims.length} dims; a source has at most 4`);
  if (new Set(dims).size !== dims.length) throw invalid(key, 'a dim name repeats');
  if (def.measures.length === 0) throw invalid(key, 'it has no measure');
  if (new Set(def.measures).size !== def.measures.length) throw invalid(key, 'a measure name repeats');
  const clash = dims.find((d) => def.measures.includes(d));
  if (clash !== undefined) throw invalid(key, `"${clash}" is both a dim and a measure`);
  for (const [fact, f] of Object.entries(def.people ?? {})) {
    const factDims = f.dims ?? [];
    if (factDims.length > 2) throw invalid(key, `fact "${fact}" has ${factDims.length} dims; a fact has at most 2`);
    const unknown = factDims.find((d) => !dims.includes(d));
    if (unknown !== undefined) throw invalid(key, `fact "${fact}" names "${unknown}", which is not a dim of the source`);
  }
  if (def.driver !== undefined && def.driver !== 'postgres') {
    throw new LaunchwrightError('stats.source.driver', `Source "${key}" names driver "${def.driver}". A custom source runs Postgres SQL, so its driver is "postgres". Declare a rollup with rollupOf to use another driver.`, {
      context: { source: key, driver: def.driver },
    });
  }
}

/**
 * A source with hand-written SQL. Throws `stats.source.invalid` for a bad key or shape and
 * `stats.source.driver` for a driver other than `postgres`.
 */
export function defineSource<const M extends string, const D extends string = never, const F extends string = never>(def: CustomSourceDef<M, D, F>): StatSource<M, D, F> {
  const loose = def as unknown as CustomSourceDef<string, string, string>;
  checkSource(loose);
  const people = Object.entries(loose.people ?? {});
  const source: StatSource<M, D, F> = {
    key: def.key,
    kind: 'custom',
    version: String(def.version),
    dims: def.dims ?? [],
    measures: def.measures,
    facts: people.map(([name]) => name as F),
    factDims: Object.fromEntries(people.map(([name, f]) => [name, (f.dims ?? []) as D[]])),
    trailingHours: positive(def.key, 'trailingHours', def.trailingHours, 48),
    backfillDays: positive(def.key, 'backfillDays', def.backfillDays, 7),
    retainedDays: def.retainedDays === undefined ? null : positive(def.key, 'retainedDays', def.retainedDays, 0),
    driver: 'postgres',
    rows: (db, window) => def.rows(db, window),
    peopleRows: (db, window) =>
      people.length === 0
        ? null
        : sql.join(
            people.map(([, f]) => sql`(${f.rows(db, window)})`),
            sql` union all `,
          ),
    first: (db) => def.first(db),
    triggerSql: () => null,
  };
  if (def.fingerprint !== undefined) source.fingerprint = def.fingerprint.bind(def);
  if (def.touched !== undefined) source.touched = def.touched.bind(def);
  return source;
}

const text = (value: SQLWrapper | string): SQL => (typeof value === 'string' ? sql`${value}::text` : sql`(${value})::text`);

/**
 * The projection columns of one fact, for `db.select(statRow({ ... })).from(...)`. `at` is a
 * timestamptz; the row keeps its UTC hour. A missing dim is `''`. `value` defaults to 1.
 */
export function statRow(o: { tenantId: SQLWrapper | string; at: SQLWrapper; measure: string; dims?: ReadonlyArray<SQLWrapper | string>; value?: SQLWrapper | number }) {
  const dims = o.dims ?? [];
  if (dims.length > 4) {
    throw new LaunchwrightError('stats.source.invalid', `statRow: measure "${o.measure}" has ${dims.length} dims; a source has at most 4.`, { context: { measure: o.measure } });
  }
  const dim = (i: number): SQL => {
    const d = dims[i];
    return typeof d === 'string' ? sql`${d}::text` : dimText(d);
  };
  const value = o.value ?? 1;
  return {
    tenant_id: sql<string>`(${o.tenantId})::uuid`.as('tenant_id'),
    hour: sql<Date>`${utcHour(o.at)}`.as('hour'),
    key: sql<string>`''::text`.as('key'),
    measure: sql<string>`${o.measure}::text`.as('measure'),
    d1: sql<string>`${dim(0)}`.as('d1'),
    d2: sql<string>`${dim(1)}`.as('d2'),
    d3: sql<string>`${dim(2)}`.as('d3'),
    d4: sql<string>`${dim(3)}`.as('d4'),
    value: (typeof value === 'number' ? sql<number>`${value}::bigint` : sql<number>`(${value})::bigint`).as('value'),
  };
}

/** The person columns of one fact, for `db.select(personRow({ ... })).from(...)`. A missing dim is `''`. */
export function personRow(o: { tenantId: SQLWrapper | string; fact: string; subject: SQLWrapper | string; d1?: SQLWrapper | string; d2?: SQLWrapper | string; at: SQLWrapper }) {
  const dim = (d: SQLWrapper | string | undefined): SQL => (typeof d === 'string' ? sql`${d}::text` : dimText(d));
  return {
    tenant_id: sql<string>`(${o.tenantId})::uuid`.as('tenant_id'),
    fact: sql<string>`${o.fact}::text`.as('fact'),
    subject: text(o.subject).as('subject'),
    d1: sql<string>`${dim(o.d1)}`.as('d1'),
    d2: sql<string>`${dim(o.d2)}`.as('d2'),
    at: sql<Date>`${o.at}`.as('at'),
  };
}

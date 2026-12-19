// The read of the `postgres` stats driver: one statement, a UNION ALL of the day rows of whole
// covered days, the hourly buckets of the other covered hours and the live projection outside the
// coverage, summed with one FILTER per measure and window.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import { statsBuckets, statsDays } from '../../schema/index.mts';
import { ceilHour, floorDay, floorHour, type Grain, HOUR_MS, type ReadAnswer, type ReadQuery, type StatSource, type StatWindow, windowsOf } from '../../services/types.mts';
import type { ReadContext } from './contract.mts';
import { ceilDay, inWindows, prefixOf, resultRows, utcTrunc } from './postgres-write.mts';

export type Side = 'c' | 'p';
type Raw = Record<string, unknown>;

/** One part of a window: stored hourly buckets, stored day rows, or the live projection. */
export interface Part {
  side: Side;
  kind: 'hour' | 'day' | 'live';
  window: StatWindow;
}

const DIMS = ['d1', 'd2', 'd3', 'd4'] as const;

export function unknownName(code: string, source: StatSource, what: string): LaunchwrightError {
  return new LaunchwrightError(code, `Stats source "${source.key}" has no ${what}.`, { context: { source: source.key, what } });
}

/** The statement comment `/* <name> *\/`, with only safe characters of the key. */
export const named = (name: string): SQL => sql.raw(`/* ${name.replace(/[^A-Za-z0-9_.-]/g, '_')} */ `);
export const sideOf = (side: Side): SQL => sql.raw(`'${side}'::text`);
export const listOf = (values: readonly string[]): SQL => sql.join(values.map((v) => sql`${v}::text`), sql`, `);
const later = (a: Date, b: Date): Date => (a > b ? a : b);
const earlier = (a: Date, b: Date): Date => (a < b ? a : b);

/** The parts of `window`. An hourly series reads no day row. */
export function planRead(side: Side, window: StatWindow, covered: StatWindow | null, grain: Grain): Part[] {
  if (covered === null) return [{ side, kind: 'live', window }];
  const from = later(window.from, ceilHour(covered.from));
  // The bucket of the hour that holds `covered.to` holds the rows before it; the live part adds the rest.
  const end = window.to <= covered.to ? window.to : earlier(window.to, ceilHour(covered.to));
  if (from >= end) return [{ side, kind: 'live', window }];
  const parts: Part[] = [];
  if (window.from < from) parts.push({ side, kind: 'live', window: { from: window.from, to: from } });
  if (window.to > covered.to) parts.push({ side, kind: 'live', window: { from: covered.to, to: window.to } });
  const dayFrom = ceilDay(from);
  const dayTo = floorDay(earlier(window.to, covered.to));
  if (grain === 'hour' || dayFrom >= dayTo) return [...parts, { side, kind: 'hour', window: { from, to: end } }];
  parts.push({ side, kind: 'day', window: { from: dayFrom, to: dayTo } });
  if (from < dayFrom) parts.push({ side, kind: 'hour', window: { from, to: dayFrom } });
  if (dayTo < end) parts.push({ side, kind: 'hour', window: { from: dayTo, to: end } });
  return parts;
}

/** Sorts answer rows by `at`, then by the group values. */
export function ordered<R extends { at?: Date }>(rows: R[], groupBy: readonly string[]): R[] {
  const label = (r: R): string => JSON.stringify(groupBy.map((g) => (r as Raw)[g]));
  return rows.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0) || (label(a) < label(b) ? -1 : label(a) > label(b) ? 1 : 0));
}

function dimColumn(source: StatSource, name: string): (typeof DIMS)[number] {
  const i = source.dims.indexOf(name);
  const column = DIMS[i];
  if (column === undefined) throw unknownName('stats.read.unknown', source, `dim "${name}"`);
  return column;
}

interface Shape {
  tenantId: string;
  measures: readonly string[];
  where: ReadonlyArray<{ column: string; value: string }>;
  grain: Grain;
  grouped: boolean;
}

const ROW = sql.raw(`null::text as side, null::timestamptz as hour, null::text as measure, ''::text as d1, ''::text as d2, ''::text as d3, ''::text as d4, 0::bigint as value`);

/** The stored rows of one side and kind: hourly buckets or day rows. */
function storedBranch(source: StatSource, shape: Shape, side: Side, kind: 'hour' | 'day', windows: StatWindow[]): SQL {
  const prefix = prefixOf(source);
  const table = kind === 'hour' ? statsBuckets : statsDays;
  const at = sql.raw(kind);
  const where = shape.where.map((w) => sql` and ${sql.raw(w.column)} = ${w.value}`);
  return sql`select ${sideOf(side)}, ${at}, substr(metric, ${prefix.length + 1}::int), d1, d2, d3, d4, value from ${table}
    where tenant_id = ${shape.tenantId}::uuid and metric in (${listOf(shape.measures.map((m) => `${prefix}${m}`))})
    and ${inWindows(sql`${at}`, windows)}${sql.join(where, sql``)}`;
}

function liveBranch(ctx: ReadContext, shape: Shape, part: Part): SQL {
  const text = (c: string): SQL => sql.raw(`coalesce(l.${c}::text, '')`);
  const where = shape.where.map((w) => sql` and ${text(w.column)} = ${w.value}`);
  return sql`select ${sideOf(part.side)}, l.hour::timestamptz, l.measure::text, ${text('d1')}, ${text('d2')}, ${text('d3')}, ${text('d4')}, l.value::bigint
    from (${ctx.live(part.window)}) as l
    where l.tenant_id::uuid = ${shape.tenantId}::uuid and l.measure::text in (${listOf(shape.measures)})${sql.join(where, sql``)}`;
}

/** Zero rows that give an ungrouped answer a row for the total, or for each point of a series. */
function fillerBranch(shape: Shape, side: Side, window: StatWindow): SQL | null {
  const zero = sql.raw(`null::text, '', '', '', '', 0::bigint`);
  if (shape.grain === 'total') return sql`select ${sideOf(side)}, ${window.from}::timestamptz, ${zero}`;
  const first = shape.grain === 'hour' ? window.from : floorDay(window.from);
  const last = shape.grain === 'hour' ? new Date(window.to.getTime() - HOUR_MS) : floorDay(new Date(window.to.getTime() - 1));
  if (last < first) return null;
  const step = sql.raw(shape.grain === 'hour' ? `interval '1 hour'` : `interval '24 hours'`);
  return sql`select ${sideOf(side)}, g, ${zero} from generate_series(${first}::timestamptz, ${last}::timestamptz, ${step}) as g`;
}

/** The UNION ALL of every part of both windows. */
function unionOf(ctx: ReadContext, source: StatSource, shape: Shape, sides: ReadonlyArray<{ side: Side; window: StatWindow }>): SQL {
  const branches: SQL[] = [sql`select ${ROW} where false`];
  for (const { side, window } of sides) {
    const parts = planRead(side, window, ctx.covered, shape.grain);
    for (const kind of ['hour', 'day'] as const) {
      const windows = parts.filter((p) => p.kind === kind).map((p) => p.window);
      if (windows.length > 0) branches.push(storedBranch(source, shape, side, kind, windows));
    }
    for (const part of parts.filter((p) => p.kind === 'live')) branches.push(liveBranch(ctx, shape, part));
    const filler = shape.grouped ? null : fillerBranch(shape, side, window);
    if (filler !== null) branches.push(filler);
  }
  return sql.join(
    branches.map((b) => sql`(${b})`),
    sql` union all `,
  );
}

function checkRead(source: StatSource, q: ReadQuery): Shape & { groupBy: Array<{ name: string; column: string }> } {
  if (q.measures.length === 0) throw unknownName('stats.read.unknown', source, 'measure in an empty list');
  for (const m of q.measures) if (!source.measures.includes(m)) throw unknownName('stats.read.unknown', source, `measure "${m}"`);
  const groupBy = (q.groupBy ?? []).map((name) => ({ name, column: dimColumn(source, name) }));
  const where = Object.entries(q.where ?? {}).flatMap(([name, value]) => (value === undefined ? [] : [{ column: dimColumn(source, name), value: value as string }]));
  return { tenantId: q.tenantId, measures: q.measures, where, grain: q.grain ?? 'total', grouped: groupBy.length > 0, groupBy };
}

/** The answer of `q` over the stored rows plus `ctx.live` outside `ctx.covered`, in one statement. */
export async function readStats(ctx: ReadContext, source: StatSource, q: ReadQuery): Promise<ReadAnswer> {
  const shape = checkRead(source, q);
  const round = (w: StatWindow): StatWindow => ({ from: floorHour(w.from), to: ceilHour(w.to) });
  const compare = q.compare === undefined || q.compare === 'previous' ? q.compare : round(q.compare);
  const { current, previous } = windowsOf({ ...round(q), ...(compare === undefined ? {} : { compare }) });
  const sides: Array<{ side: Side; window: StatWindow }> = [{ side: 'c', window: current }];
  if (previous !== null) sides.push({ side: 'p', window: previous });

  const keys: SQL[] = [];
  if (shape.grain !== 'total') keys.push(sql`${utcTrunc(shape.grain, sql`b.hour`)} as at`);
  shape.groupBy.forEach((g, i) => keys.push(sql`b.${sql.raw(g.column)} as ${sql.raw(`g${i}`)}`));
  const sums = sides.flatMap(({ side }) =>
    shape.measures.map((m, i) => sql`coalesce(sum(b.value) filter (where b.side = ${sideOf(side)} and b.measure = ${m}::text), 0)::bigint as ${sql.raw(`${side}${i}`)}`),
  );
  const counts = sql.raw(`count(*) filter (where b.side = 'c')::int as n_c, count(*) filter (where b.side = 'p')::int as n_p`);
  const groupBy = keys.length === 0 ? sql`` : sql.raw(` group by ${keys.map((_, i) => i + 1).join(', ')}`);
  const statement = sql`${named(`stats.read.${source.key}`)}select now() as as_of, r.* from (values (1)) as one(x) left join (
    select ${sql.join([...keys, ...sums, counts], sql`, `)} from (${unionOf(ctx, source, shape, sides)}) as b${groupBy}
  ) as r on true`;
  const rows = resultRows<Raw>(await ctx.db.execute(statement));
  const asOf = new Date(rows[0]?.as_of as string | Date);
  const answer = (side: Side): ReadAnswer['current'] => {
    const out = rows
      .filter((r) => Number(r[`n_${side}`] ?? 0) > 0)
      .map((r) => ({
        ...(shape.grain === 'total' ? {} : { at: new Date(r.at as string | Date) }),
        ...Object.fromEntries(shape.groupBy.map((g, i) => [g.name, String(r[`g${i}`])])),
        ...Object.fromEntries(shape.measures.map((m, i) => [m, Number(r[`${side}${i}`])])),
      }));
    return ordered(out, shape.groupBy.map((g) => g.name)) as ReadAnswer['current'];
  };
  return { asOf, current: answer('c'), ...(previous === null ? {} : { previous: answer('p') }) };
}

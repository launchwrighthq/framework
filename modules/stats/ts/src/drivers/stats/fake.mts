import type { Db } from '@launchwrighthq/db';
import { BaseDriver, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import type { SQLWrapper } from 'drizzle-orm';
import {
  DAY_MS,
  ceilHour,
  floorDay,
  floorHour,
  HOUR_MS,
  type PeopleAnswer,
  type PeopleQuery,
  type ReadAnswer,
  type ReadQuery,
  type StatSource,
  type StatWindow,
  windowsOf,
} from '../../services/types.mts';
import { type DriverHeld, type ReadContext, STATS_SPEC_VERSION, type StatsDriver } from './contract.mts';

/** Config of the `fake` driver. It takes no key. */
export const fakeStatsConfig = z.strictObject({});

interface Projected {
  tenantId: string;
  hour: number;
  key: string;
  measure: string;
  dims: readonly [string, string, string, string];
  value: number;
}

interface Person {
  tenantId: string;
  fact: string;
  subject: string;
  d1: string;
  d2: string;
  day: number;
  at: number;
}

interface Store {
  rows: Projected[];
  people: Person[];
}

type Raw = Record<string, unknown>;
/** The person column of a group dim on one fact; null when the fact lacks the dim. */
type Column = 'd1' | 'd2' | null;

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const moment = (v: unknown): number => (v instanceof Date ? v.getTime() : new Date(String(v)).getTime());
const ceilDay = (at: Date): number => Math.ceil(at.getTime() / DAY_MS) * DAY_MS;

async function fetchRows(db: Db, query: SQLWrapper): Promise<Raw[]> {
  return ((await db.execute(query)) as unknown as { rows: Raw[] }).rows;
}

const projected = (r: Raw): Projected => ({
  tenantId: text(r.tenant_id),
  hour: floorHour(new Date(moment(r.hour))).getTime(),
  key: text(r.key),
  measure: text(r.measure),
  dims: [text(r.d1), text(r.d2), text(r.d3), text(r.d4)],
  value: Number(r.value),
});

const person = (r: Raw): Person => {
  const at = moment(r.at);
  return { tenantId: text(r.tenant_id), fact: text(r.fact), subject: text(r.subject), d1: text(r.d1), d2: text(r.d2), day: floorDay(new Date(at)).getTime(), at };
};

const personKey = (p: Person): string => JSON.stringify([p.tenantId, p.fact, p.day, p.subject, p.d1, p.d2]);

/** One row per person key, with the earliest `at`. */
function dedupe(people: readonly Person[]): Person[] {
  const byKey = new Map<string, Person>();
  for (const p of people) {
    const kept = byKey.get(personKey(p));
    if (kept === undefined || p.at < kept.at) byKey.set(personKey(p), p);
  }
  return [...byKey.values()];
}

/** The rows of `next` that `prev` lacks plus the rows of `prev` that `next` lacks, counted as multisets. */
function changes<T>(prev: readonly T[], next: readonly T[]): number {
  const counts = new Map<string, number>();
  for (const r of prev) counts.set(JSON.stringify(r), (counts.get(JSON.stringify(r)) ?? 0) + 1);
  for (const r of next) counts.set(JSON.stringify(r), (counts.get(JSON.stringify(r)) ?? 0) - 1);
  let n = 0;
  for (const c of counts.values()) n += Math.abs(c);
  return n;
}

const inside = (at: number, w: StatWindow): boolean => at >= w.from.getTime() && at < w.to.getTime();
const inSpans = (at: number, spans: readonly StatWindow[]): boolean => spans.some((w) => inside(at, w));

/** `window` cut into the part that `covered` holds and the parts outside it. */
function split(window: StatWindow, covered: StatWindow | null): { stored: StatWindow | null; live: StatWindow[] } {
  if (covered === null) return { stored: null, live: [window] };
  const from = Math.max(window.from.getTime(), covered.from.getTime());
  const to = Math.min(window.to.getTime(), covered.to.getTime());
  if (from >= to) return { stored: null, live: [window] };
  const live: StatWindow[] = [];
  if (window.from.getTime() < from) live.push({ from: window.from, to: new Date(from) });
  if (to < window.to.getTime()) live.push({ from: new Date(to), to: window.to });
  return { stored: { from: new Date(from), to: new Date(to) }, live };
}

function unknown(code: string, source: StatSource, what: string): LaunchwrightError {
  return new LaunchwrightError(code, `Stats source "${source.key}" has no ${what}.`, { context: { source: source.key, what } });
}

/** The column index of each named dim of `source`. Throws `stats.read.unknown` for a name the source lacks. */
function dimIndex(source: StatSource, name: string): number {
  const i = source.dims.indexOf(name);
  if (i < 0) throw unknown('stats.read.unknown', source, `dim "${name}"`);
  return i;
}

/** Sorts answer rows by `at`, then by the group values. */
function ordered<R extends { at?: Date }>(rows: R[], groupBy: readonly string[]): R[] {
  const label = (r: R): string => JSON.stringify(groupBy.map((g) => (r as Record<string, unknown>)[g]));
  return rows.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0) || (label(a) < label(b) ? -1 : label(a) > label(b) ? 1 : 0));
}

/** The points of a series: each UTC hour or day of `window`. */
function points(window: StatWindow, grain: 'hour' | 'day'): number[] {
  const step = grain === 'hour' ? HOUR_MS : DAY_MS;
  const out: number[] = [];
  for (let at = grain === 'hour' ? window.from.getTime() : floorDay(window.from).getTime(); at < window.to.getTime(); at += step) out.push(at);
  return out;
}

interface Shape {
  grain: 'total' | 'hour' | 'day';
  groupBy: ReadonlyArray<{ name: string; index: number }>;
  measures: readonly string[];
}

/** Sums `rows` into answer rows. A total with no group and a series with no group have a row for every point. */
function sumRows(rows: readonly Projected[], window: StatWindow, shape: Shape): Array<Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  const zero = (at: number | null, group: string[]): Record<string, unknown> => ({
    ...(at === null ? {} : { at: new Date(at) }),
    ...Object.fromEntries(shape.groupBy.map((g, i) => [g.name, group[i]])),
    ...Object.fromEntries(shape.measures.map((m) => [m, 0])),
  });
  const pointOf = (hour: number): number | null => (shape.grain === 'total' ? null : shape.grain === 'hour' ? hour : floorDay(new Date(hour)).getTime());
  if (shape.groupBy.length === 0) {
    for (const at of shape.grain === 'total' ? [null] : points(window, shape.grain)) out.set(JSON.stringify([at]), zero(at, []));
  }
  for (const r of rows) {
    const at = pointOf(r.hour);
    const group = shape.groupBy.map((g) => r.dims[g.index] as string);
    const key = JSON.stringify([at, ...group]);
    const row = out.get(key) ?? zero(at, group);
    row[r.measure] = (row[r.measure] as number) + r.value;
    out.set(key, row);
  }
  return ordered([...out.values()] as Array<{ at?: Date }>, shape.groupBy.map((g) => g.name)) as Array<Record<string, unknown>>;
}

/**
 * A stats driver for tests. It keeps the projected rows of each source in memory and sums them at
 * read time. `asOf` is the moment of the read on its clock.
 */
export class FakeStatsDriver extends BaseDriver implements StatsDriver {
  private readonly stores = new Map<string, Store>();
  private readonly clock: Clock;

  constructor(cfg: Record<string, unknown> = {}, deps: { clock?: Clock } = {}) {
    super('fake', STATS_SPEC_VERSION, []);
    fakeStatsConfig.parse(cfg);
    this.clock = deps.clock ?? systemClock;
  }

  private store(source: StatSource): Store {
    let s = this.stores.get(source.key);
    if (s === undefined) {
      s = { rows: [], people: [] };
      this.stores.set(source.key, s);
    }
    return s;
  }

  async apply(db: Db, source: StatSource, hours: readonly StatWindow[], rows: SQLWrapper): Promise<number> {
    const spans = hours.map((w) => ({ from: floorHour(w.from), to: ceilHour(w.to) }));
    const next = (await fetchRows(db, rows)).map(projected).filter((r) => inSpans(r.hour, spans));
    const s = this.store(source);
    const prev = s.rows.filter((r) => inSpans(r.hour, spans));
    s.rows = [...s.rows.filter((r) => !inSpans(r.hour, spans)), ...next];
    return changes(prev, next);
  }

  async applyPeople(db: Db, source: StatSource, days: readonly StatWindow[], rows: SQLWrapper): Promise<number> {
    const spans = days.map((w) => ({ from: floorDay(w.from), to: new Date(ceilDay(w.to)) }));
    const next = dedupe((await fetchRows(db, rows)).map(person).filter((p) => inSpans(p.day, spans)));
    const s = this.store(source);
    const prev = s.people.filter((p) => inSpans(p.day, spans));
    s.people = [...s.people.filter((p) => !inSpans(p.day, spans)), ...next];
    return changes(prev, next);
  }

  async read(ctx: ReadContext, source: StatSource, query: ReadQuery): Promise<ReadAnswer> {
    if (query.measures.length === 0) throw unknown('stats.read.unknown', source, 'measure in an empty list');
    for (const m of query.measures) if (!source.measures.includes(m)) throw unknown('stats.read.unknown', source, `measure "${m}"`);
    const groupBy = (query.groupBy ?? []).map((name) => ({ name, index: dimIndex(source, name) }));
    const where = Object.entries(query.where ?? {}).flatMap(([name, value]) => (value === undefined ? [] : [{ index: dimIndex(source, name), value }]));
    const shape: Shape = { grain: query.grain ?? 'total', groupBy, measures: query.measures };
    const keep = (r: Projected): boolean => r.tenantId === query.tenantId && query.measures.includes(r.measure) && where.every((w) => r.dims[w.index] === w.value);
    const round = (w: StatWindow): StatWindow => ({ from: floorHour(w.from), to: ceilHour(w.to) });
    const compare = query.compare === undefined || query.compare === 'previous' ? query.compare : round(query.compare);
    const { current, previous } = windowsOf({ ...round(query), ...(compare === undefined ? {} : { compare }) });
    const answer = async (window: StatWindow): Promise<Array<Record<string, unknown>>> => {
      const { stored, live } = split(window, ctx.covered);
      const rows = stored === null ? [] : this.store(source).rows.filter((r) => inside(r.hour, stored));
      for (const w of live) rows.push(...(await fetchRows(ctx.db, ctx.live(w))).map(projected));
      return sumRows(rows.filter(keep), window, shape);
    };
    const cur = await answer(current);
    const prev = previous === null ? null : await answer(previous);
    return { asOf: this.clock.date(), current: cur as ReadAnswer['current'], ...(prev === null ? {} : { previous: prev as ReadAnswer['current'] }) };
  }

  async people(ctx: ReadContext, source: StatSource, query: PeopleQuery): Promise<PeopleAnswer> {
    if (query.facts.length === 0) throw unknown('stats.people.unknown', source, 'fact in an empty list');
    for (const f of query.facts) if (!source.facts.includes(f)) throw unknown('stats.people.unknown', source, `fact "${f}"`);
    const groupBy = query.groupBy ?? [];
    // A fact without a group dim counts under ''. A dim that no requested fact has is unknown.
    const column = (fact: string, dim: string): Column => {
      const i = (source.factDims[fact] ?? []).indexOf(dim);
      return i < 0 ? null : i === 0 ? 'd1' : 'd2';
    };
    for (const d of groupBy) {
      if (query.facts.every((f) => column(f, d) === null)) throw unknown('stats.people.unknown', source, `dim "${d}" on the facts ${query.facts.join(', ')}`);
    }
    const columns = new Map(query.facts.map((f) => [f, groupBy.map((d) => column(f, d))]));
    const { current, previous } = windowsOf(query);
    for (const w of previous === null ? [current] : [current, previous]) {
      if (w.from.getTime() % DAY_MS !== 0 || w.to.getTime() % DAY_MS !== 0 || w.from >= w.to) {
        throw new LaunchwrightError('stats.people.range', `A people read of "${source.key}" needs UTC midnights with from before to.`, {
          context: { source: source.key, from: w.from.toISOString(), to: w.to.toISOString() },
        });
      }
    }
    // Stored person rows answer only the whole UTC days inside the coverage.
    const days = ctx.covered === null ? null : { from: new Date(ceilDay(ctx.covered.from)), to: floorDay(ctx.covered.to) };
    const answer = async (window: StatWindow): Promise<Array<Record<string, unknown>>> => {
      const { stored, live } = split(window, days);
      const rows = stored === null ? [] : this.store(source).people.filter((p) => inside(p.day, stored));
      for (const w of live) {
        const liveRows = ctx.livePeople(w);
        if (liveRows !== null) rows.push(...(await fetchRows(ctx.db, liveRows)).map(person).filter((p) => inside(p.at, w)));
      }
      return countPeople(rows.filter((p) => p.tenantId === query.tenantId), query.facts, groupBy, columns);
    };
    const cur = await answer(current);
    const prev = previous === null ? null : await answer(previous);
    return { asOf: this.clock.date(), current: cur as PeopleAnswer['current'], ...(prev === null ? {} : { previous: prev as PeopleAnswer['current'] }) };
  }

  async reset(_db: Db, source: StatSource, opts: { keepBefore?: Date } = {}): Promise<void> {
    const s = this.store(source);
    const cut = opts.keepBefore?.getTime();
    s.rows = cut === undefined ? [] : s.rows.filter((r) => r.hour < cut);
    s.people = cut === undefined ? [] : s.people.filter((p) => p.day < cut);
  }

  async erase(_db: Db, subject: string): Promise<number> {
    let n = 0;
    for (const s of this.stores.values()) {
      const kept = s.people.filter((p) => p.subject !== subject);
      n += s.people.length - kept.length;
      s.people = kept;
    }
    return n;
  }

  async fold(_db: Db, from: string, to: string): Promise<number> {
    if (from === to) return 0;
    let n = 0;
    for (const s of this.stores.values()) {
      const moved = s.people.filter((p) => p.subject === from);
      n += moved.length;
      s.people = dedupe([...s.people.filter((p) => p.subject !== from), ...moved.map((p) => ({ ...p, subject: to }))]);
    }
    return n;
  }

  async held(_db: Db, source: StatSource): Promise<DriverHeld> {
    return { rows: this.store(source).rows.length };
  }
}

/** Distinct subjects per group and fact. A total with no group has one row, zero when empty. */
function countPeople(rows: readonly Person[], facts: readonly string[], groupBy: readonly string[], columns: Map<string, Column[]>): Array<Record<string, unknown>> {
  const groups = new Map<string, { row: Record<string, unknown>; seen: Map<string, Set<string>> }>();
  const groupOf = (values: string[]): { row: Record<string, unknown>; seen: Map<string, Set<string>> } => {
    const key = JSON.stringify(values);
    let g = groups.get(key);
    if (g === undefined) {
      g = { row: { ...Object.fromEntries(groupBy.map((d, i) => [d, values[i]])), ...Object.fromEntries(facts.map((f) => [f, 0])) }, seen: new Map(facts.map((f) => [f, new Set<string>()])) };
      groups.set(key, g);
    }
    return g;
  };
  if (groupBy.length === 0) groupOf([]);
  for (const p of rows) {
    const cols = columns.get(p.fact);
    if (cols === undefined) continue;
    const g = groupOf(cols.map((c) => (c === null ? '' : p[c])));
    g.seen.get(p.fact)?.add(p.subject);
  }
  for (const g of groups.values()) for (const f of facts) g.row[f] = g.seen.get(f)?.size ?? 0;
  return ordered([...groups.values()].map((g) => g.row as { at?: Date }), groupBy) as Array<Record<string, unknown>>;
}

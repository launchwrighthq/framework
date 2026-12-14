// The event map that the pixel types share: one row per key, what the vendor gets for it, where it
// is sent, and a switch. A key is `pageview` (the page call of the browser pixel), a fact kind, or
// `goal.<n>` of a goal that the integration reports. Each pixel type gives its row shape; this file
// holds the rules. Pure: no database, no network.
import { goalKind, goalNumberOf } from './facts-kinds.mts';
import { partnerError } from './errors.mts';

/** The page call of the browser pixel. It needs no fact kind. */
export const PAGEVIEW = 'pageview';

/** Where a row is sent: by the server, by the browser pixel of the app, or by both. */
export const MAP_WHERE = ['server', 'app', 'both'] as const;
export type MapWhere = (typeof MAP_WHERE)[number];

export type MapRow = {
  key: string;
  on: boolean;
  /** Absent on a row stored before the choice: `app` for `pageview`, else `server`. */
  where?: MapWhere;
};

/** A row as a caller sends it: the key, the switch and the vendor fields of the type. */
export type RawMapRow = { key: string; on: boolean } & Record<string, unknown>;

/** What the engine needs of the rows of one pixel type. */
export interface RowShape<R extends MapRow> {
  /** The default row of a key that is not a goal, or null when the type has no row for it. */
  fixed(key: string): R | null;
  /** The default row of a goal: goal 1 on, a later goal off. */
  goalRow(key: string, opts: { on: boolean }): R;
  /** The row of a caller for a known key, or null to refuse it. */
  read(key: string, raw: RawMapRow): R | null;
}

/** What a map check reads: the fact kinds of the app, the goals of the integration, and the terms. */
export interface MapScope {
  /** The fact kinds that are not goals, in the order of the registry. */
  kinds: readonly string[];
  /** The goal numbers that the integration reports. */
  goals: readonly number[];
  /** True when the terms of the partner allow the kind. */
  allowed(kind: string): boolean;
}

/** The fact kind of a key, or null for `pageview`. */
export const kindOfKey = (key: string): string | null => (key === PAGEVIEW ? null : key);

/** The default place of a key: the page call is a browser call, every fact goes from the server. */
const defaultWhere = (key: string): MapWhere => (key === PAGEVIEW ? 'app' : 'server');

/** Where a row is sent. */
export const whereOf = (row: MapRow): MapWhere => row.where ?? defaultWhere(row.key);

/** The keys of a map: `pageview`, the fact kinds, then the goals in ascending order. */
export function mapKeys(kinds: readonly string[], goals: readonly number[]): string[] {
  const numbers = [...new Set(goals)].sort((a, b) => a - b);
  return [PAGEVIEW, ...kinds.filter((k) => goalNumberOf(k) === null), ...numbers.map(goalKind)];
}

/** The default rows of a map. A key that the type has no row for is left out. */
export function defaultRows<R extends MapRow>(shape: RowShape<R>, kinds: readonly string[], goals: readonly number[]): R[] {
  return mapKeys(kinds, goals).flatMap((key) => {
    const n = goalNumberOf(key);
    const row = n === null ? shape.fixed(key) : shape.goalRow(key, { on: n === 1 });
    return row === null ? [] : [{ ...row, where: defaultWhere(key) }];
  });
}

function refuseRow(key: string): never {
  throw partnerError(400, 'partners.integration.mapping', `The event map row ${key} is not valid for this type.`, { key });
}

/** The place of a row of the caller. The page call has no server event, so it stays `app`. */
function checkWhere(key: string, raw: unknown): MapWhere {
  if (raw === undefined) return defaultWhere(key);
  if (!(MAP_WHERE as readonly unknown[]).includes(raw) || (key === PAGEVIEW && raw !== 'app')) refuseRow(key);
  return raw as MapWhere;
}

/** Every key once, in the order of the defaults. A key that `raw` leaves out keeps its `base` row, else its default turned off. */
function merged<R extends MapRow>(shape: RowShape<R>, raw: readonly RawMapRow[], base: readonly R[] | null, scope: MapScope): R[] {
  const defaults = defaultRows(shape, scope.kinds, scope.goals);
  const given = new Map<string, R>();
  for (const r of raw) {
    if (!defaults.some((d) => d.key === r.key) || given.has(r.key)) refuseRow(r.key);
    const { where, ...vendor } = r;
    const row = shape.read(r.key, vendor as RawMapRow);
    if (row === null) refuseRow(r.key);
    given.set(r.key, { ...row, where: checkWhere(r.key, where) });
  }
  return defaults.map((d) => ({ ...(given.get(d.key) ?? base?.find((b) => b.key === d.key) ?? { ...d, on: false }) }));
}

/**
 * The map after a create (`current` null) or an edit. A row may be on only while the terms allow
 * its kind, unless it was on before: an edit keeps a kind that the operator withheld later. A
 * default that the caller did not send starts off for a withheld kind. A goal that the
 * integration no longer reports loses its row, and a new goal gets its default.
 */
export function checkRows<R extends MapRow>(shape: RowShape<R>, input: readonly RawMapRow[] | undefined, current: readonly R[] | null, scope: MapScope): R[] {
  const base = current ?? defaultRows(shape, scope.kinds, scope.goals);
  const newGoals = defaultRows(shape, [], scope.goals).filter((d) => goalNumberOf(d.key) !== null && !base.some((b) => b.key === d.key));
  const rows = merged(shape, input ?? [], [...base, ...newGoals], scope);
  for (const row of rows) {
    const kind = kindOfKey(row.key);
    const kept = current?.some((c) => c.key === row.key && c.on) ?? false;
    if (!row.on || kind === null || scope.allowed(kind) || kept) continue;
    if (input?.some((r) => r.key === row.key && r.on) === true) {
      throw partnerError(400, 'partners.integration.kind', `The terms of the partner do not allow ${kind}.`, { kind });
    }
    row.on = false;
  }
  return rows;
}

/** The row of a key when it is on and the server sends it, else null. A row of the app alone sends nothing from here. */
export function rowFor<R extends MapRow>(rows: readonly R[], key: string): R | null {
  const row = rows.find((r) => r.key === key);
  return row?.on === true && whereOf(row) !== 'app' ? row : null;
}

/** The fact kinds that the server sends: each row that is on and not of the app alone, `pageview` left out. */
export function kindsOn(rows: readonly MapRow[]): string[] {
  return rows.filter((r) => r.key !== PAGEVIEW && rowFor(rows, r.key) !== null).map((r) => r.key);
}

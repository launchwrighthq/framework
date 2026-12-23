// The page of a DataGrid that holds its rows (`rows` instead of `source`): the filters, the search,
// the sort and the page run on the client. Pure functions, so each rule has a unit test.
import { multiValues, rangeKeysOf } from './grid-filter-values.mts';
import type { GridState } from './grid-state.mts';
import type { GridFilterType } from './grid-types.mts';

/** The URL key of the search box. */
export const SEARCH_KEY = 'q';

/** Past this count, a grid with `rows` logs a warning: page such a list on the server. */
export const STATIC_ROWS_WARN = 1000;

export interface StaticOptions {
  /**
   * The type of each filter key. A `select` or `chips` filter matches the whole value, a `text`
   * filter a part, and a `multi` filter one of its values. A range filter holds its two ends.
   */
  filterTypes: Readonly<Record<string, GridFilterType>>;
  /** The keys the search box reads. */
  searchKeys: readonly string[];
}

/** The text of a cell value, for a match and a sort. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const field = (row: unknown, key: string): unknown => (row as Record<string, unknown>)[key];
const blank = (value: unknown): boolean => value === null || value === undefined || value === '';

/** The milliseconds of a date value, for a compare with an instant. */
const timeOf = (value: unknown): number => (typeof value === 'number' ? value : value instanceof Date ? value.getTime() : Date.parse(String(value)));

/** Checks the two ends of a range filter. The last instant is outside a `date-range`, and the last number inside a `number-range`. */
function inRange(value: unknown, type: 'date-range' | 'number-range', from: string | undefined, to: string | undefined): boolean {
  if (from === undefined && to === undefined) return true;
  if (blank(value)) return false;
  if (type === 'date-range') {
    const at = timeOf(value);
    return (from === undefined || at >= Date.parse(from)) && (to === undefined || at < Date.parse(to));
  }
  const n = Number(value);
  return (from === undefined || n >= Number(from)) && (to === undefined || n <= Number(to));
}

function matches(row: unknown, filters: Readonly<Record<string, string>>, opts: StaticOptions): boolean {
  const ranges = Object.entries(opts.filterTypes).flatMap(([key, type]) => (type === 'date-range' || type === 'number-range' ? [{ key, type, ends: rangeKeysOf(key) }] : []));
  const ends = new Set(ranges.flatMap((range) => [range.ends.from, range.ends.to]));
  if (!ranges.every((range) => inRange(field(row, range.key), range.type, filters[range.ends.from], filters[range.ends.to]))) return false;
  return Object.entries(filters).every(([key, value]) => {
    if (ends.has(key)) return true;
    const want = value.toLowerCase();
    if (key === SEARCH_KEY) return opts.searchKeys.some((k) => valueText(field(row, k)).toLowerCase().includes(want));
    const text = valueText(field(row, key)).toLowerCase();
    const type = opts.filterTypes[key];
    if (type === 'multi') return multiValues(want).includes(text);
    if (type === 'boolean') return (text === 'true') === (want === 'true');
    return type === 'select' || type === 'chips' ? text === want : text.includes(want);
  });
}

/** Numbers compare as numbers, other values as text in the order of the locale. */
function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return valueText(a).localeCompare(valueText(b), undefined, { numeric: true });
}

/** The rows that match the filters and the search, in the sort order. An empty value sorts last in both directions. */
export function staticRows<R>(rows: readonly R[], state: Pick<GridState, 'filters' | 'sort'>, opts: StaticOptions): R[] {
  const kept = rows.filter((row) => matches(row, state.filters, opts));
  const sort = state.sort;
  if (sort === null) return kept;
  const sign = sort.dir === 'asc' ? 1 : -1;
  return kept.sort((x, y) => {
    const a = field(x, sort.key);
    const b = field(y, sort.key);
    if (blank(a) || blank(b)) return blank(a) === blank(b) ? 0 : blank(a) ? 1 : -1;
    return sign * compare(a, b);
  });
}

/** One page of the rows that match, and the count of every match. */
export function staticPage<R>(rows: readonly R[], state: GridState, opts: StaticOptions): { rows: R[]; total: number } {
  const all = staticRows(rows, state, opts);
  const start = (state.page - 1) * state.pageSize;
  return { rows: all.slice(start, start + state.pageSize), total: all.length };
}

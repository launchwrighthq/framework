// The state of a DataGrid in the URL: page, page size, sort, cursor and filters. A copied link
// opens the same rows. Pure functions, so the URL rules have their own tests.

export type SortDir = 'asc' | 'desc';

export interface GridSort {
  key: string;
  dir: SortDir;
}

export interface GridState {
  /** 1 and up. Offset paging only. */
  page: number;
  pageSize: number;
  sort: GridSort | null;
  /** The keyset cursor of the page. Cursor paging only. */
  cursor: string | null;
  /** Filter values by filter key. An empty value is no filter. */
  filters: Record<string, string>;
}

export interface GridStateOptions {
  /** A prefix for every key, for two grids on one page. Default none. */
  prefix?: string;
  /** The filter keys the grid reads. Other query keys are not filters. */
  filterKeys: readonly string[];
  /** The column keys that can sort. A sort on another key is ignored. */
  sortKeys: readonly string[];
  defaultPageSize: number;
  /** The page sizes the grid offers. A size outside the list falls back to the default. */
  pageSizes: readonly number[];
  defaultSort?: GridSort | null;
}

const key = (opts: GridStateOptions, name: string): string => `${opts.prefix ?? ''}${name}`;

/** Reads the grid state from the search params. A bad value falls back to its default. */
export function readGridState(params: URLSearchParams, opts: GridStateOptions): GridState {
  const pageText = params.get(key(opts, 'page'));
  const page = pageText !== null && /^[1-9][0-9]{0,6}$/.test(pageText) ? Number(pageText) : 1;
  const sizeText = Number(params.get(key(opts, 'size')));
  const pageSize = opts.pageSizes.includes(sizeText) ? sizeText : opts.defaultPageSize;
  const sortText = params.get(key(opts, 'sort'));
  let sort: GridSort | null = opts.defaultSort ?? null;
  if (sortText) {
    const dir: SortDir = sortText.startsWith('-') ? 'desc' : 'asc';
    const name = sortText.replace(/^-/, '');
    if (opts.sortKeys.includes(name)) sort = { key: name, dir };
  }
  const filters: Record<string, string> = {};
  for (const f of opts.filterKeys) {
    const value = params.get(key(opts, f));
    if (value !== null && value !== '') filters[f] = value;
  }
  return { page, pageSize, sort, cursor: params.get(key(opts, 'cursor')) || null, filters };
}

/**
 * Writes the grid state into a copy of the search params. Defaults are left out, so a grid in
 * its first state has a clean URL. Other params of the page stay.
 */
export function writeGridState(params: URLSearchParams, state: GridState, opts: GridStateOptions): URLSearchParams {
  const next = new URLSearchParams(params);
  const put = (name: string, value: string | null): void => {
    if (value === null || value === '') next.delete(key(opts, name));
    else next.set(key(opts, name), value);
  };
  put('page', state.page > 1 ? String(state.page) : null);
  put('size', state.pageSize !== opts.defaultPageSize ? String(state.pageSize) : null);
  const def = opts.defaultSort ?? null;
  const same = state.sort?.key === def?.key && state.sort?.dir === def?.dir;
  put('sort', state.sort === null || same ? null : `${state.sort.dir === 'desc' ? '-' : ''}${state.sort.key}`);
  put('cursor', state.cursor);
  for (const f of opts.filterKeys) put(f, state.filters[f] ?? null);
  return next;
}

/** The next sort of a click on a column header: ascending, then descending, then none. */
export function nextSort(current: GridSort | null, column: string): GridSort | null {
  if (current?.key !== column) return { key: column, dir: 'asc' };
  return current.dir === 'asc' ? { key: column, dir: 'desc' } : null;
}

/** A filter change goes back to the first page and drops the cursor. */
export function withFilter(state: GridState, filter: string, value: string): GridState {
  const filters = { ...state.filters };
  if (value === '') delete filters[filter];
  else filters[filter] = value;
  return { ...state, filters, page: 1, cursor: null };
}

/** The saved column layout of a grid per user (`grid.<id>` preference). */
export interface ColumnLayout {
  /** Column keys in display order. Keys the grid no longer has are dropped; new keys go last. */
  order: string[];
  hidden: string[];
  /** Column widths in pixels by key, set by the operator. A key without a width takes the column default. */
  widths?: Record<string, number>;
}

/** The narrowest and the widest column, in pixels. */
export const COLUMN_WIDTH = { min: 48, max: 1200 } as const;

/** A width held inside `min` (default `COLUMN_WIDTH.min`) and `COLUMN_WIDTH.max`, in whole pixels. */
export function clampWidth(width: number, min: number = COLUMN_WIDTH.min): number {
  return Math.round(Math.min(COLUMN_WIDTH.max, Math.max(min, width)));
}

/** The layout with the width of `key` set, or removed with null. An empty width map leaves the layout. */
export function withWidth(layout: ColumnLayout, key: string, width: number | null): ColumnLayout {
  const widths = { ...layout.widths };
  if (width === null) delete widths[key];
  else widths[key] = width;
  const rest: ColumnLayout = { order: layout.order, hidden: layout.hidden };
  return Object.keys(widths).length === 0 ? rest : { ...rest, widths };
}

/** Applies a saved layout to the columns of the grid. A column the layout does not name keeps its default. */
export function applyLayout<C extends { key: string; hidden?: boolean }>(columns: readonly C[], layout: ColumnLayout | null): Array<C & { visible: boolean }> {
  if (layout === null) return columns.map((c) => ({ ...c, visible: !c.hidden }));
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const ordered = [...layout.order.filter((k) => byKey.has(k)), ...columns.map((c) => c.key).filter((k) => !layout.order.includes(k))];
  const hidden = new Set(layout.hidden);
  return ordered.map((k) => {
    const c = byKey.get(k) as C;
    const saved = layout.order.includes(k);
    return { ...c, visible: !hidden.has(k) && (saved || !c.hidden) };
  });
}

/** True for a value that has the shape of a `ColumnLayout`. */
export function isColumnLayout(value: unknown): value is ColumnLayout {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { order?: unknown; hidden?: unknown; widths?: unknown };
  const widths =
    v.widths === undefined ||
    (typeof v.widths === 'object' && v.widths !== null && !Array.isArray(v.widths) && Object.values(v.widths).every((w) => typeof w === 'number' && Number.isFinite(w) && w > 0));
  return widths && Array.isArray(v.order) && v.order.every((k) => typeof k === 'string') && Array.isArray(v.hidden) && v.hidden.every((k) => typeof k === 'string');
}

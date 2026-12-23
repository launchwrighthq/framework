// The rows of a DataGrid: the state options from the props, and the read of the source or of `rows`.
import { useEffect, useMemo } from 'react';
import { usePoll } from './data.mts';
import { filterKeysOf } from './grid-filter-values.mts';
import type { GridState, GridStateOptions } from './grid-state.mts';
import { SEARCH_KEY, STATIC_ROWS_WARN, staticPage, staticRows } from './grid-static.mts';
import type { DataGridProps, DataGridRowsProps, DataGridSourceProps } from './grid-types.mts';

/** The page size of a grid that names no page sizes. */
const DEFAULT_PAGE_SIZE = 25;

/** The rows on screen and the state of their read. */
export interface GridData<R> {
  rows: R[];
  total: number | null;
  nextCursor: string | null;
  firstLoad: boolean;
  loading: boolean;
  /** A read runs while old rows show. */
  refetching: boolean;
  error: Error | null;
  /** The time of the answer that gave the rows, or null when it is not known. */
  readAt: number | null;
  refresh: () => void;
}

/** The grid state options from the props: filter and sort keys, page sizes, prefix and default sort. */
export function useGridOptions<R>(props: DataGridProps<R>, pageSizes: readonly number[], saved: number | null): GridStateOptions {
  const fallback = props.defaultPageSize ?? (props.pageSizes === undefined ? DEFAULT_PAGE_SIZE : (pageSizes[0] ?? DEFAULT_PAGE_SIZE));
  const defaultPageSize = saved !== null && pageSizes.includes(saved) ? saved : fallback;
  return useMemo(
    () => ({
      filterKeys: [...(props.search !== undefined ? [SEARCH_KEY] : []), ...(props.filters ?? []).flatMap(filterKeysOf)],
      sortKeys: props.columns.filter((c) => c.sortable).map((c) => c.key),
      defaultPageSize,
      pageSizes,
      ...(props.prefix !== undefined ? { prefix: props.prefix } : {}),
      ...(props.defaultSort !== undefined ? { defaultSort: props.defaultSort } : {}),
    }),
    [props.search, props.filters, props.columns, defaultPageSize, props.prefix, props.defaultSort, pageSizes.join(',')],
  );
}

/** The rows of a grid with `rows`: filtered, sorted and, unless plain, one page of them. */
function staticData<R>(props: DataGridRowsProps<R>, state: GridState): GridData<R> {
  const base = { nextCursor: null, loading: false, refetching: false, readAt: null, error: props.error ?? null, refresh: props.onRetry ?? (() => undefined) };
  if (props.rows === undefined) return { ...base, rows: [], total: null, firstLoad: base.error === null };
  const opts = {
    filterTypes: Object.fromEntries((props.filters ?? []).map((f) => [f.key, f.type])),
    searchKeys: props.columns.map((c) => c.key),
  };
  if (props.plain) {
    const rows = staticRows(props.rows, state, opts);
    return { ...base, rows, total: rows.length, firstLoad: false };
  }
  return { ...base, ...staticPage(props.rows, state, opts), firstLoad: false };
}

/** The rows of the grid: from the source on the server, or from `rows` on the client. `wait` holds the first read. */
export function useGridData<R>(props: DataGridProps<R>, state: GridState, { wait }: { wait: boolean }): GridData<R> {
  const source = props.source;
  const refreshMs = source === undefined ? null : ((props as DataGridSourceProps<R>).refreshMs ?? null);
  const refreshKey = source === undefined ? undefined : (props as DataGridSourceProps<R>).refreshKey;
  const poll = usePoll((signal) => (source as DataGridSourceProps<R>['source'])(state, signal), refreshMs, {
    key: JSON.stringify([state, refreshKey ?? null]),
    skip: source === undefined || wait,
  });
  const count = props.source === undefined ? props.rows?.length : undefined;
  useEffect(() => {
    if (count !== undefined && count > STATIC_ROWS_WARN) console.warn(`DataGrid ${props.id} holds ${count} rows on the client. Page them on the server.`);
  }, [count, props.id]);
  if (source === undefined) return staticData(props as DataGridRowsProps<R>, state);
  // The render between the end of `wait` and the start of the read has no answer and no read yet.
  const first = poll.data === undefined && poll.error === null;
  return {
    rows: poll.data?.rows ?? [],
    total: poll.data?.total ?? null,
    nextCursor: poll.data?.nextCursor ?? null,
    firstLoad: first,
    loading: poll.loading || wait,
    refetching: poll.loading && poll.data !== undefined,
    error: poll.error,
    readAt: poll.readAt ?? null,
    refresh: poll.refresh,
  };
}

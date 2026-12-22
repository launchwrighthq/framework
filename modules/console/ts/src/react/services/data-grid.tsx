// DataGrid: the one table of the console. With `source` it pages on the server; with `rows` it
// holds the rows and pages on the client. Page, page size, sort, cursor, search and filters live
// in the URL; the column order, the hidden columns, the widths and the page size are saved per
// operator. `plain` hides the toolbar and the pager for a short table and keeps its state local.
import { Button, EmptyState, type SelectOption, TableSkeleton, type TableSkeletonColumn, useTimeZone } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext, useEffect, useId, useMemo, useState } from 'react';
import { type BulkAction, BulkBar } from './bulk-bar.tsx';
import { type CellKind, isBlank, NUMERIC_KINDS } from './cell-format.mts';
import { type CellOptions, renderCell } from './cells.tsx';
import { ConsoleContext } from './context.tsx';
import { usePoll } from './data.mts';
import { CutText } from './grid-cells.tsx';
import { ColumnMenu, type ColumnLayoutState, fixedColumnLayout, useColumnLayout, useColumnSizing } from './grid-columns.tsx';
import { GridPager, PAGE_SIZES, usePageSizePreference } from './grid-pager.tsx';
import { type RowAction, RowActionsCell, RowActionsHead } from './grid-row-actions.tsx';
import { type RowSelection, SelectPageCell, SelectRowCell, useRowSelection } from './grid-selection.tsx';
import { type GridSort, type GridState, type GridStateOptions, nextSort, readGridState, writeGridState } from './grid-state.mts';
import { SEARCH_KEY, STATIC_ROWS_WARN, staticPage, staticRows, valueText } from './grid-static.mts';
import { GridToolbar } from './grid-toolbar.tsx';
import { ACTIONS_WIDTH, SELECT_WIDTH } from './grid-widths.mts';
import { english, type Translate } from './i18n.mts';
import { type ConsoleIconName, Icon } from './icons.tsx';
import { LoadFailure } from './load-failure.tsx';
import type { PreferenceState } from './preferences.mts';
import { useSearchParams } from './router.tsx';
import './css/grid.css';

export interface GridColumn<R> {
  key: string;
  label: string;
  /** The cell. Default: the cell of `kind`, else the text of `row[key]`. A text result cuts on one line. */
  render?: (row: R) => ReactNode;
  /** How the cell shows `row[key]`: `number`, `percent`, `money`, `date`, `relative`, `copy`, `link`, `status` and more. */
  kind?: CellKind;
  /** The options of the cell kind: currency, link target, status tone, digits, time zone. */
  cell?: CellOptions<R>;
  /** The grid can sort by this key. */
  sortable?: boolean;
  /** Hidden until the operator shows it. */
  hidden?: boolean;
  /** The default width in pixels. Absent: the column shares the free width. */
  width?: number;
  /** The narrowest width. Default: the minimum of the kind, and never less than the header. */
  minWidth?: number;
  /** Takes all the free width of the table. */
  grow?: boolean;
}

export interface GridFilter {
  key: string;
  label: string;
  /** `chips` draws segmented chips, for two to four choices; `select` a select, for more. */
  type: 'text' | 'select' | 'chips';
  /** The choices of a `select` or `chips` filter. An empty choice (`''`) means no filter. */
  options?: SelectOption[];
}

/** What the source gets: the grid state in the URL. The search box value is the filter `q`. */
export type GridQuery = GridState;

export interface GridPage<R> {
  rows: R[];
  /** The count of every matching row (offset paging). Null or absent: the grid offers a next page while a page is full. */
  total?: number | null;
  /** The cursor of the next page (cursor paging). Null: the last page. */
  nextCursor?: string | null;
}

export interface DataGridCommonProps<R> {
  /** The grid id. The saved layout is the preference `grid.<id>`, the page size `grid.<id>.page-size`. */
  id: string;
  /** The table name for assistive technology. */
  label: string;
  columns: GridColumn<R>[];
  rowKey: (row: R) => string;
  filters?: GridFilter[];
  /** The noun of a search box, for example `users`: placeholder "Search users", URL key `q`. */
  search?: string;
  /** `offset` (page numbers, default) or `cursor` (keyset pages). */
  paging?: 'offset' | 'cursor';
  /** The rows-per-page choices. Default 10, 25, 50 and 100. */
  pageSizes?: number[];
  defaultPageSize?: number;
  defaultSort?: GridSort | null;
  /** A prefix for the URL keys, for two grids on one page. */
  prefix?: string;
  onRowClick?: (row: R) => void;
  /** More controls on the right of the toolbar. */
  toolbar?: ReactNode;
  /** Actions on the selected rows. An action the operator may not run is left out; with none left, rows have no check box. */
  bulkActions?: readonly BulkAction<R>[];
  /** The items of the row menu. The grid adds a 48 px end column with a kebab button. */
  rowActions?: (row: R) => readonly RowAction[];
  /** No toolbar, no pager and no saved layout: every row shows. For a table of fewer than 25 rows. */
  plain?: boolean;
  /** The text of an empty table. Default "No rows." */
  emptyText?: string;
  /** The icon above the empty text. */
  emptyIcon?: ConsoleIconName;
  /** The sentence under the empty text of a table with no filter: what a row is and how one starts. */
  emptyDescription?: string;
  /** The next step of an empty table with no filter, for example the create button of the page. */
  emptyAction?: ReactNode;
}

export interface DataGridSourceProps<R> extends DataGridCommonProps<R> {
  source: (query: GridQuery, signal: AbortSignal) => Promise<GridPage<R>>;
  /** Reads again on this interval. Default: no interval. */
  refreshMs?: number | null;
  /** A change reads the source again while the old rows stay dimmed, for example a range outside the grid. */
  refreshKey?: string;
  rows?: never;
}

export interface DataGridRowsProps<R> extends DataGridCommonProps<R> {
  /** Every row. Undefined while they load. The grid filters, sorts and pages them. */
  rows: readonly R[] | undefined;
  /** The error of the read of the rows. */
  error?: Error | null;
  /** Reads the rows again, for the retry button of the error. */
  onRetry?: () => void;
  source?: never;
}

export type DataGridProps<R> = DataGridSourceProps<R> | DataGridRowsProps<R>;

const numeric = (c: { kind?: CellKind }): boolean => c.kind !== undefined && NUMERIC_KINDS.has(c.kind);
const CUT_KINDS: ReadonlySet<CellKind> = new Set(['text', 'id', 'link']);
/** The skeleton rows of the first load of a plain grid, which has no page size. */
const SKELETON_ROWS = 8;
/** The page size of a grid that names no page sizes. */
const DEFAULT_PAGE_SIZE = 25;

/** The rows on screen and the state of their read. */
interface GridData<R> {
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

/** The props that the parts of the grid share. */
interface GridParts<R> {
  props: DataGridProps<R>;
  state: GridState;
  go: (next: GridState) => void;
  t: Translate;
  layout: ColumnLayoutState<R>;
  selection: RowSelection<R> | null;
}

/** The grid state options from the props: filter and sort keys, page sizes, prefix and default sort. */
function useGridOptions<R>(props: DataGridProps<R>, pageSizes: readonly number[], saved: number | null): GridStateOptions {
  const fallback = props.defaultPageSize ?? (props.pageSizes === undefined ? DEFAULT_PAGE_SIZE : (pageSizes[0] ?? DEFAULT_PAGE_SIZE));
  const defaultPageSize = saved !== null && pageSizes.includes(saved) ? saved : fallback;
  return useMemo(
    () => ({
      filterKeys: [...(props.search !== undefined ? [SEARCH_KEY] : []), ...(props.filters ?? []).map((f) => f.key)],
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
function useGridData<R>(props: DataGridProps<R>, state: GridState, wait: boolean): GridData<R> {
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
  const first = poll.data === undefined && poll.error === null && (poll.loading || wait);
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

/** The header row: the select-page cell, one sortable and resizable header per shown column, then the row menu header. */
function GridHead<R>({ props, state, go, t, layout, selection, rows }: GridParts<R> & { rows: R[] }): ReactNode {
  return (
    <thead>
      <tr>
        {selection !== null ? <SelectPageCell rows={rows} rowKey={props.rowKey} selection={selection} t={t} /> : null}
        {layout.shown.map((c) => {
          const sorted = state.sort?.key === c.key ? state.sort.dir : null;
          const label = <span className="lw-console-th-label">{c.label}</span>;
          return (
            <th key={c.key} data-key={c.key} scope="col" className={numeric(c) ? 'lw-console-cell-end' : undefined} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}>
              {c.sortable ? (
                <button type="button" className="lw-console-sort" onClick={() => go({ ...state, sort: nextSort(state.sort, c.key), page: 1, cursor: null })}>
                  {label}
                  <span className="lw-console-sort-icon" data-sorted={sorted ?? undefined} aria-hidden="true">
                    <Icon name={sorted === 'asc' ? 'arrow-up' : sorted === 'desc' ? 'arrow-down' : 'arrow-up-down'} size={13} />
                  </span>
                </button>
              ) : (
                label
              )}
              {props.plain ? null : <span className="lw-console-resize" aria-hidden="true" data-resize={c.key} onPointerDown={(e) => layout.startResize(c, e)} />}
            </th>
          );
        })}
        {props.rowActions !== undefined ? <RowActionsHead t={t} /> : null}
      </tr>
    </thead>
  );
}

/**
 * The cell of one column: a text value cuts on one line and shows its full value in a tooltip. A
 * `date` or `datetime` cell takes `timeZone` when its column sets none.
 */
function cellOf<R>(c: GridColumn<R>, row: R, t: Translate, timeZone: string): ReactNode {
  if (c.render) {
    const out = c.render(row);
    return typeof out === 'string' || typeof out === 'number' ? <CutText text={String(out)} /> : out;
  }
  const value = (row as Record<string, unknown>)[c.key];
  if (c.kind === undefined || c.kind === 'text') return isBlank(value) ? valueText(value) : <CutText text={valueText(value)} />;
  const node = renderCell(c.kind, value, row, { timeZone, ...c.cell }, t);
  return CUT_KINDS.has(c.kind) && !isBlank(value) ? <CutText text={valueText(value)}>{node}</CutText> : node;
}

/** The body rows: the select-row cell, one cell per shown column, then the row menu. */
function GridBody<R>({ props, t, layout, selection, rows, stale }: Omit<GridParts<R>, 'state' | 'go'> & { rows: R[]; stale: boolean }): ReactNode {
  const timeZone = useTimeZone();
  return (
    <tbody data-stale={stale ? 'true' : undefined}>
      {rows.map((row) => (
        <tr
          key={props.rowKey(row)}
          onClick={props.onRowClick ? () => props.onRowClick?.(row) : undefined}
          className={props.onRowClick ? 'lw-console-row-link' : undefined}
          aria-selected={selection !== null ? selection.has(props.rowKey(row)) : undefined}
        >
          {selection !== null ? <SelectRowCell row={row} id={props.rowKey(row)} selection={selection} t={t} /> : null}
          {layout.shown.map((c) => (
            <td key={c.key} className={numeric(c) ? 'lw-console-cell-end' : undefined} data-kind={c.kind}>
              {cellOf(c, row, t, timeZone)}
            </td>
          ))}
          {props.rowActions !== undefined ? <RowActionsCell actions={props.rowActions(row)} t={t} /> : null}
        </tr>
      ))}
    </tbody>
  );
}

/** The first load: the kit table placeholder, one row per row of the page, a bar in each shown column. */
function SkeletonBody<R>({ props, state, layout, selection }: Pick<GridParts<R>, 'props' | 'state' | 'layout' | 'selection'>): ReactNode {
  const columns: TableSkeletonColumn[] = [
    ...(selection !== null ? [{ blank: true }] : []),
    ...layout.shown.map((c): TableSkeletonColumn => ({ align: numeric(c) ? 'end' : 'start' })),
    ...(props.rowActions !== undefined ? [{ blank: true }] : []),
  ];
  return <TableSkeleton rows={props.plain ? SKELETON_ROWS : state.pageSize} columns={columns} />;
}

/** The table in its scroll box, with the column widths of the width rules and the progress bar of a refetch. */
function GridTable<R>(parts: GridParts<R> & { data: GridData<R> }): ReactNode {
  const { props, t, layout, selection, data } = parts;
  const actions = props.rowActions !== undefined;
  const sizing = useColumnSizing(layout, (selection !== null ? SELECT_WIDTH : 0) + (actions ? ACTIONS_WIDTH : 0));
  const empty = data.rows.length === 0;
  return (
    <div className="lw-console-scroll" ref={sizing.box}>
      {data.refetching ? <div className="lw-console-grid-progress" role="progressbar" aria-label={t('console.grid.loading')} /> : null}
      <table
        className="lw-console-table"
        aria-label={props.label}
        aria-busy={data.loading ? 'true' : undefined}
        data-state={data.firstLoad ? 'loading' : data.error && empty ? 'error' : empty && !data.loading ? 'empty' : 'ready'}
        style={{ tableLayout: 'fixed', width: sizing.total === null ? '100%' : `${sizing.total}px` }}
      >
        <colgroup>
          {selection !== null ? <col className="lw-console-select" style={{ width: `${SELECT_WIDTH}px` }} /> : null}
          {layout.shown.map((c) => (
            <col key={c.key} data-key={c.key} style={{ width: `${sizing.widths.get(c.key) ?? 0}px` }} />
          ))}
          {actions ? <col className="lw-console-row-actions" style={{ width: `${ACTIONS_WIDTH}px` }} /> : null}
        </colgroup>
        <GridHead {...parts} rows={data.rows} />
        {data.firstLoad ? <SkeletonBody {...parts} /> : <GridBody {...parts} rows={data.rows} stale={data.refetching} />}
      </table>
    </div>
  );
}

interface GridViewProps<R> {
  props: DataGridProps<R>;
  layout: ColumnLayoutState<R>;
  params: URLSearchParams;
  setParams: (next: URLSearchParams) => void;
  /** The saved page size, or null for a plain grid. */
  size: PreferenceState<number> | null;
}

interface GridEmptyProps {
  text: string | undefined;
  icon: ConsoleIconName | undefined;
  description: string | undefined;
  action: ReactNode;
  filtered: boolean;
  t: Translate;
  clear: () => void;
}

/** The empty state: a filtered grid offers to clear its filters, an unfiltered one shows its next step. */
function GridEmpty({ text, icon, description, action, filtered, t, clear }: GridEmptyProps): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      icon={icon === undefined ? undefined : <Icon name={icon} size={24} />}
      title={filtered ? t('console.grid.filteredEmpty') : (text ?? t('console.grid.empty'))}
      description={filtered ? undefined : description}
      actions={
        filtered ? (
          <Button variant="secondary" size="sm" onClick={clear}>
            {t('console.grid.clearFilters')}
          </Button>
        ) : (
          action
        )
      }
    />
  );
}

function GridView<R>({ props, layout, params, setParams, size }: GridViewProps<R>): ReactNode {
  const ctx = useContext(ConsoleContext);
  const t: Translate = ctx?.t ?? english;
  const pageSizes = props.pageSizes ?? PAGE_SIZES;
  const opts = useGridOptions(props, pageSizes, size?.value ?? null);
  const state = readGridState(params, opts);
  const data = useGridData(props, state, size !== null && !size.ready && !params.has(`${props.prefix ?? ''}size`));
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const actions = (props.bulkActions ?? []).filter((a) => ctx === null || ctx.can(a.permission ?? null));
  const rowSelection = useRowSelection(props.rowKey, JSON.stringify([state.filters, state.sort, state.pageSize]));
  const selection = actions.length > 0 ? rowSelection : null;
  const go = (next: GridState): void => setParams(writeGridState(params, next, opts));
  const parts: GridParts<R> = { props, state, go, t, layout, selection };
  const pages = data.total === null ? null : Math.max(1, Math.ceil(data.total / state.pageSize));
  const cursor = (props.paging ?? 'offset') === 'cursor';
  const hasNext = cursor ? data.nextCursor !== null : pages !== null ? state.page < pages : data.rows.length === state.pageSize;
  const bulk = selection !== null && ctx !== null ? <BulkBar actions={actions} selection={selection} ctx={ctx} onDone={data.refresh} /> : null;
  const plain = props.plain === true;
  return (
    <div className="lw-console-grid" data-plain={plain ? 'true' : undefined}>
      {plain ? null : (
        <GridToolbar
          filters={props.filters ?? []}
          search={props.search}
          state={state}
          go={go}
          t={t}
          bulk={bulk}
          tools={props.toolbar}
          menu={{ id: menuId, open: menuOpen, toggle: () => setMenuOpen(!menuOpen), body: menuOpen ? <ColumnMenu id={menuId} layout={layout} t={t} /> : null }}
        />
      )}
      {data.error ? <LoadFailure error={data.error} onRetry={data.refresh} t={t} className="lw-console-grid-error" {...(data.rows.length > 0 ? { staleAt: data.readAt } : {})} /> : null}
      <GridTable {...parts} data={data} />
      {!data.loading && !data.firstLoad && data.rows.length === 0 && !data.error ? (
        <GridEmpty
          text={props.emptyText}
          icon={props.emptyIcon}
          description={props.emptyDescription}
          action={props.emptyAction}
          filtered={Object.keys(state.filters).length > 0}
          t={t}
          clear={() => go({ ...state, filters: {}, page: 1, cursor: null })}
        />
      ) : null}
      {plain || data.firstLoad ? null : (
        <GridPager
          label={props.label}
          cursor={cursor}
          state={state}
          go={go}
          t={t}
          pages={pages}
          hasNext={hasNext}
          nextCursor={data.nextCursor}
          count={data.rows.length}
          total={data.total}
          pageSizes={pageSizes}
          onPageSize={(pageSize) => {
            size?.save(pageSize);
            go({ ...state, pageSize, page: 1, cursor: null });
          }}
        />
      )}
    </div>
  );
}

/** A grid with a saved layout and page size, and its state in the URL. */
function SavedGrid<R>({ props }: { props: DataGridProps<R> }): ReactNode {
  const layout = useColumnLayout(props.id, props.columns);
  const size = usePageSizePreference(props.id);
  const [params, setParams] = useSearchParams();
  return <GridView props={props} layout={layout} params={params} setParams={setParams} size={size} />;
}

/** A plain grid: its sort stays in the component, and it saves nothing. */
function PlainGrid<R>({ props }: { props: DataGridProps<R> }): ReactNode {
  const layout = useMemo(() => fixedColumnLayout(props.columns), [props.columns]);
  const [params, setParams] = useState(() => new URLSearchParams());
  return <GridView props={props} layout={layout} params={params} setParams={setParams} size={null} />;
}

export function DataGrid<R>(props: DataGridProps<R>): ReactNode {
  return props.plain ? <PlainGrid props={props} /> : <SavedGrid props={props} />;
}

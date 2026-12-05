// DataGrid: a server-paged table. Page, page size, sort, cursor and filters live in the URL; the
// column order, the hidden columns and the widths are saved per operator (`grid.<id>` preference).
// With bulk actions, a check box column selects rows and the bulk bar runs an action on them.
import { Button, EmptyState, Input, pageWindow, Select, type SelectOption, TableSkeleton } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext, useId, useMemo, useState } from 'react';
import { type BulkAction, BulkBar } from './bulk-bar.tsx';
import { type CellKind, NUMERIC_KINDS } from './cell-format.mts';
import { type CellOptions, renderCell } from './cells.tsx';
import { ColumnMenu, type ColumnLayoutState, useColumnLayout } from './grid-columns.tsx';
import { ConsoleContext } from './context.tsx';
import { usePoll } from './data.mts';
import { type GridSort, type GridState, type GridStateOptions, nextSort, readGridState, withFilter, writeGridState } from './grid-state.mts';
import { type RowSelection, SelectPageCell, SelectRowCell, useRowSelection } from './grid-selection.tsx';
import { english, type Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import { LoadFailure } from './load-failure.tsx';
import { useSearchParams } from './router.tsx';

export interface GridColumn<R> {
  key: string;
  label: string;
  /** The cell. Default: the cell of `kind`, else the text of `row[key]`. */
  render?: (row: R) => ReactNode;
  /** How the cell shows `row[key]`: `number`, `percent`, `money`, `date`, `relative`, `copy`, `link`, `status` and more. */
  kind?: CellKind;
  /** The options of the cell kind: currency, link target, status tone, digits, time zone. */
  cell?: CellOptions<R>;
  /** The server can sort by this key. */
  sortable?: boolean;
  /** Hidden until the operator shows it. */
  hidden?: boolean;
  /** The default width in pixels. Absent: the table sizes the column. */
  width?: number;
  /** The narrowest width a resize allows. Default `COLUMN_WIDTH.min`. */
  minWidth?: number;
}

export interface GridFilter {
  key: string;
  label: string;
  type: 'text' | 'select';
  /** The choices of a `select` filter. An empty choice (`''`) means no filter. */
  options?: SelectOption[];
}

/** What the source gets: the grid state in the URL. */
export type GridQuery = GridState;

export interface GridPage<R> {
  rows: R[];
  /** The count of every matching row (offset paging). Null or absent: the grid offers a next page while a page is full. */
  total?: number | null;
  /** The cursor of the next page (cursor paging). Null: the last page. */
  nextCursor?: string | null;
}

export interface DataGridProps<R> {
  /** The grid id. The saved column layout is the preference `grid.<id>`. */
  id: string;
  /** The table name for assistive technology. */
  label: string;
  source: (query: GridQuery, signal: AbortSignal) => Promise<GridPage<R>>;
  columns: GridColumn<R>[];
  rowKey: (row: R) => string;
  filters?: GridFilter[];
  /** `offset` (page numbers, default) or `cursor` (keyset pages). */
  paging?: 'offset' | 'cursor';
  pageSizes?: number[];
  defaultPageSize?: number;
  defaultSort?: GridSort | null;
  /** A prefix for the URL keys, for two grids on one page. */
  prefix?: string;
  /** Reads again on this interval. Default: no interval. */
  refreshMs?: number | null;
  onRowClick?: (row: R) => void;
  /** More controls on the right of the toolbar. */
  toolbar?: ReactNode;
  /** Actions on the selected rows. An action the operator may not run is left out; with none left, rows have no check box. */
  bulkActions?: readonly BulkAction<R>[];
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const numeric = (c: { kind?: CellKind }): boolean => c.kind !== undefined && NUMERIC_KINDS.has(c.kind);

/** The props that the parts of the grid share. */
interface GridParts<R> {
  props: DataGridProps<R>;
  state: GridState;
  go: (next: GridState) => void;
  t: Translate;
}

/** The grid state options from the props: filter and sort keys, page sizes, prefix and default sort. */
function useGridOptions<R>(props: DataGridProps<R>, pageSizes: number[]): GridStateOptions {
  return useMemo(
    () => ({
      filterKeys: (props.filters ?? []).map((f) => f.key),
      sortKeys: props.columns.filter((c) => c.sortable).map((c) => c.key),
      defaultPageSize: props.defaultPageSize ?? pageSizes[0] ?? 25,
      pageSizes,
      ...(props.prefix !== undefined ? { prefix: props.prefix } : {}),
      ...(props.defaultSort !== undefined ? { defaultSort: props.defaultSort } : {}),
    }),
    [props.filters, props.columns, props.defaultPageSize, props.prefix, props.defaultSort, pageSizes.join(',')],
  );
}

/** The header row: the select-page cell, then one sortable and resizable header per shown column. */
function GridHead<R>({ props, state, go, t, layout, rows, selection }: GridParts<R> & { layout: ColumnLayoutState<R>; rows: R[]; selection: RowSelection<R> | null }): ReactNode {
  return (
    <thead>
      <tr>
        {selection !== null ? <SelectPageCell rows={rows} rowKey={props.rowKey} selection={selection} t={t} /> : null}
        {layout.shown.map((c) => {
          const sorted = state.sort?.key === c.key ? state.sort.dir : null;
          return (
            <th key={c.key} scope="col" className={numeric(c) ? 'lw-console-cell-end' : undefined} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}>
              {c.sortable ? (
                <button type="button" className="lw-console-sort" onClick={() => go({ ...state, sort: nextSort(state.sort, c.key), page: 1, cursor: null })}>
                  {c.label}
                  {sorted ? <span aria-hidden="true">{sorted === 'asc' ? ' ▲' : ' ▼'}</span> : null}
                </button>
              ) : (
                c.label
              )}
              <span className="lw-console-resize" aria-hidden="true" data-resize={c.key} onPointerDown={(e) => layout.startResize(c, e)} />
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

/** The body rows: the select-row cell, then one cell per shown column. */
function GridBody<R>({ props, t, layout, rows, selection }: Omit<GridParts<R>, 'state' | 'go'> & { layout: ColumnLayoutState<R>; rows: R[]; selection: RowSelection<R> | null }): ReactNode {
  const ctx = useContext(ConsoleContext);
  const cellOf = (c: GridColumn<R>, row: R): ReactNode => {
    if (c.render) return c.render(row);
    const value = (row as Record<string, unknown>)[c.key];
    return c.kind ? renderCell(c.kind, value, row, c.cell ?? {}, ctx?.t ?? english) : cellText(value);
  };
  return (
    <tbody>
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
              {cellOf(c, row)}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

/** A step button of the pager: a chevron with the step name as its label. */
function PagerStep({ label, icon, disabled, onClick, text }: { label: string; icon: string; disabled: boolean; onClick: () => void; text?: boolean }): ReactNode {
  return (
    <Button variant="ghost" size="sm" className="lw-console-pager-step" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {icon === 'chevron' ? null : <Icon name={icon} size={16} />}
      {text ? <span>{label}</span> : null}
      {icon === 'chevron' ? <Icon name={icon} size={16} /> : null}
    </Button>
  );
}

/** The rows the page shows, as "1 to 25 of 240", or without the total when the source gives none. */
function rangeText(t: Translate, state: GridState, count: number, total: number | null): string | null {
  if (count === 0) return null;
  const from = (state.page - 1) * state.pageSize + 1;
  const to = from + count - 1;
  return total === null ? t('console.grid.rangeOpen', { from, to }) : t('console.grid.range', { from, to, total });
}

/** The pager: the row range, then first and next for cursor paging, or previous, the page window and next. */
function GridPager<R>({ props, state, go, t, pages, hasNext, nextCursor, count, total }: GridParts<R> & { pages: number | null; hasNext: boolean; nextCursor: string | null; count: number; total: number | null }): ReactNode {
  const cursor = (props.paging ?? 'offset') === 'cursor';
  const range = cursor ? null : rangeText(t, state, count, total);
  const single = !cursor && pages === 1;
  if (single && range === null) return null;
  const to = (page: number): void => go({ ...state, page });
  return (
    <nav className="lw-console-pager" aria-label={props.label}>
      <span className="lw-console-pager-range">{range}</span>
      {cursor ? (
        <span className="lw-console-pager-steps">
          <PagerStep label={t('console.grid.first')} icon="chevron-left" text disabled={state.cursor === null} onClick={() => go({ ...state, cursor: null })} />
          <PagerStep label={t('console.grid.next')} icon="chevron" text disabled={!hasNext} onClick={() => go({ ...state, cursor: nextCursor })} />
        </span>
      ) : single ? null : (
        <span className="lw-console-pager-steps">
          <PagerStep label={t('console.grid.previous')} icon="chevron-left" disabled={state.page <= 1} onClick={() => to(state.page - 1)} />
          {pages === null ? (
            <span className="lw-console-pager-text">{t('console.grid.pageOpen', { page: state.page })}</span>
          ) : (
            pageWindow(state.page, pages).map((entry, i) =>
              entry === 'gap' ? (
                <span key={`gap-${i}`} className="lw-pager__gap" aria-hidden="true">
                  …
                </span>
              ) : (
                <button
                  key={entry}
                  type="button"
                  className={entry === state.page ? 'lw-pager__item lw-pager__item--current' : 'lw-pager__item'}
                  aria-label={t('console.grid.pageOpen', { page: entry })}
                  aria-current={entry === state.page ? 'page' : undefined}
                  onClick={() => to(entry)}
                >
                  {entry}
                </button>
              ),
            )
          )}
          <PagerStep label={t('console.grid.next')} icon="chevron" disabled={!hasNext} onClick={() => to(state.page + 1)} />
        </span>
      )}
    </nav>
  );
}

/** The toolbar: one compact control per filter, the bulk bar, the project controls and the column menu. */
function GridToolbar<R>({ props, state, go, t, bulk, menu }: GridParts<R> & { bulk: ReactNode; menu: { id: string; open: boolean; toggle: () => void; body: ReactNode } }): ReactNode {
  return (
    <div className="lw-console-grid-toolbar">
      {(props.filters ?? []).map((f) =>
        f.type === 'select' ? (
          <Select key={f.key} className="lw-console-filter" label={f.label} options={f.options ?? []} value={state.filters[f.key] ?? ''} onChange={(e) => go(withFilter(state, f.key, e.target.value))} />
        ) : (
          <Input
            key={f.key}
            className="lw-console-filter lw-console-filter-search"
            label={f.label}
            placeholder={f.label}
            type="search"
            value={state.filters[f.key] ?? ''}
            onChange={(e) => go(withFilter(state, f.key, e.target.value))}
          />
        ),
      )}
      {bulk}
      <div className="lw-console-grid-tools">
        {props.toolbar}
        <div className="lw-console-grid-menu">
          <Button variant="secondary" size="sm" aria-expanded={menu.open} aria-controls={menu.id} onClick={menu.toggle}>
            <Icon name="columns" size={16} />
            {t('console.grid.columns')}
          </Button>
          {menu.body}
        </div>
      </div>
    </div>
  );
}

export function DataGrid<R>(props: DataGridProps<R>): ReactNode {
  const ctx = useContext(ConsoleContext);
  const t: Translate = ctx?.t ?? ((key: string) => key);
  const [params, setParams] = useSearchParams();
  const paging = props.paging ?? 'offset';
  const opts = useGridOptions(props, props.pageSizes ?? [25, 50, 100]);
  const state = readGridState(params, opts);
  const poll = usePoll((signal) => props.source(state, signal), props.refreshMs ?? null, { key: JSON.stringify(state) });
  const layout = useColumnLayout(props.id, props.columns);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const actions = (props.bulkActions ?? []).filter((a) => ctx === null || ctx.can(a.permission ?? null));
  const rowSelection = useRowSelection(props.rowKey, JSON.stringify([state.filters, state.sort, state.pageSize]));
  const selection = actions.length > 0 ? rowSelection : null;

  const go = (next: GridState): void => setParams(writeGridState(params, next, opts));
  const parts: GridParts<R> = { props, state, go, t };
  const rows = poll.data?.rows ?? [];
  const total = poll.data?.total ?? null;
  const pages = total === null ? null : Math.max(1, Math.ceil(total / state.pageSize));
  const hasNext = paging === 'cursor' ? Boolean(poll.data?.nextCursor) : pages !== null ? state.page < pages : rows.length === state.pageSize;
  const filtered = Object.keys(state.filters).length > 0;
  const sized = layout.shown.some((c) => layout.widthOf(c) !== undefined);
  const firstLoad = poll.loading && poll.data === undefined && poll.error === null;
  const bulk = selection !== null && ctx !== null ? <BulkBar actions={actions} selection={selection} ctx={ctx} onDone={poll.refresh} /> : null;

  return (
    <div className="lw-console-grid">
      <GridToolbar
        {...parts}
        bulk={bulk}
        menu={{ id: menuId, open: menuOpen, toggle: () => setMenuOpen(!menuOpen), body: menuOpen ? <ColumnMenu id={menuId} layout={layout} t={t} /> : null }}
      />
      {poll.error ? <LoadFailure error={poll.error} onRetry={poll.refresh} t={t} className="lw-console-grid-error" /> : null}
      <div className="lw-console-scroll">
        <table
          className="lw-console-table"
          aria-label={props.label}
          aria-busy={poll.loading ? 'true' : undefined}
          data-state={firstLoad ? 'loading' : poll.error && rows.length === 0 ? 'error' : rows.length === 0 && !poll.loading ? 'empty' : 'ready'}
          style={sized ? { tableLayout: 'fixed' } : undefined}
        >
          {sized ? (
            <colgroup>
              {selection !== null ? <col className="lw-console-select" /> : null}
              {layout.shown.map((c) => {
                const width = layout.widthOf(c);
                return <col key={c.key} data-key={c.key} style={width === undefined ? undefined : { width: `${width}px` }} />;
              })}
            </colgroup>
          ) : null}
          <GridHead {...parts} layout={layout} rows={rows} selection={selection} />
          <GridBody props={props} t={t} layout={layout} rows={rows} selection={selection} />
        </table>
      </div>
      {firstLoad ? <TableSkeleton rows={5} columns={Math.max(1, layout.shown.length + (selection !== null ? 1 : 0))} /> : null}
      {!poll.loading && rows.length === 0 && !poll.error ? (
        <EmptyState
          className="lw-console-empty"
          title={filtered ? t('console.grid.filteredEmpty') : t('console.grid.empty')}
          actions={
            filtered ? (
              <Button variant="secondary" size="sm" onClick={() => go({ ...state, filters: {}, page: 1, cursor: null })}>
                {t('console.grid.clearFilters')}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      <GridPager {...parts} pages={pages} hasNext={hasNext} nextCursor={poll.data?.nextCursor ?? null} count={rows.length} total={total} />
    </div>
  );
}

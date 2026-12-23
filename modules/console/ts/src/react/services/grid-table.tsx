// The table of a DataGrid: the header, the row of totals, the rows and the placeholder of the first
// load, in a scroll box whose header stays in place.
import { InfoTooltip, TableSkeleton, type TableSkeletonColumn, useLocale, useTimeZone } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { type CellKind, formatCell, isBlank, NUMERIC_KINDS } from './cell-format.mts';
import { renderCell } from './cells.tsx';
import { CutText } from './grid-cells.tsx';
import { type ColumnLayoutState, useColumnSizing } from './grid-columns.tsx';
import type { GridData } from './grid-data.mts';
import { RowActionsCell, RowActionsHead } from './grid-row-actions.tsx';
import { type RowSelection, SelectPageCell, SelectRowCell } from './grid-selection.tsx';
import { type GridState, nextSort } from './grid-state.mts';
import { valueText } from './grid-static.mts';
import type { DataGridProps, GridColumn, GridTotalRow } from './grid-types.mts';
import { ACTIONS_WIDTH, SELECT_WIDTH } from './grid-widths.mts';
import type { Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import './css/grid.css';

const numeric = (c: { kind?: CellKind }): boolean => c.kind !== undefined && NUMERIC_KINDS.has(c.kind);
const CUT_KINDS: ReadonlySet<CellKind> = new Set(['text', 'id', 'link']);
/** The skeleton rows of the first load of a plain grid, which has no page size. */
const SKELETON_ROWS = 8;

/** The props that the parts of the grid share. */
export interface GridParts<R> {
  props: DataGridProps<R>;
  state: GridState;
  go: (next: GridState) => void;
  t: Translate;
  layout: ColumnLayoutState<R>;
  selection: RowSelection<R> | null;
}

/** One header: the label, or the sort button with its icon, then the hint and the resize handle. */
function HeadCell<R>({ c, props, state, go, t, layout }: Omit<GridParts<R>, 'selection'> & { c: GridColumn<R> }): ReactNode {
  const sorted = state.sort?.key === c.key ? state.sort.dir : null;
  const label = <span className="lw-console-th-label">{c.label}</span>;
  return (
    <th data-key={c.key} scope="col" className={numeric(c) ? 'lw-console-cell-end' : undefined} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}>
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
      {c.hint === undefined ? null : <InfoTooltip className="lw-console-th-hint" text={c.hint} label={t('console.grid.hint', { column: c.label })} side="bottom" />}
      {props.plain ? null : <span className="lw-console-resize" aria-hidden="true" data-resize={c.key} onPointerDown={(e) => layout.startResize(c, e)} />}
    </th>
  );
}

/** One total in the look of its column. A value that is no number shows as it is. */
function totalOf<R>(c: GridColumn<R>, value: ReactNode, locale: string | undefined): ReactNode {
  if (typeof value !== 'number' || c.kind === undefined || !numeric(c)) return value;
  const { currency, digits, locale: own = locale } = c.cell ?? {};
  return formatCell(c.kind, value, {
    ...(own === undefined ? {} : { locale: own }),
    ...(digits === undefined ? {} : { digits }),
    ...(typeof currency === 'string' ? { currency } : {}),
  });
}

/** The row of totals. Its label takes the columns before the first total. */
function TotalRow<R>({ total, columns, lead, tail }: { total: GridTotalRow; columns: readonly GridColumn<R>[]; lead: number; tail: number }): ReactNode {
  const locale = useLocale();
  const found = columns.findIndex((c) => total.values[c.key] !== undefined);
  const before = found === -1 ? columns.length : found;
  const span = lead + before;
  return (
    <tr className="lw-console-total">
      {span === 0 ? null : (
        <th scope="row" colSpan={span} data-inset={lead > 0 ? 'true' : undefined}>
          {total.label}
        </th>
      )}
      {columns.slice(before).map((c) => (
        <td key={c.key} className={numeric(c) ? 'lw-console-cell-end' : undefined}>
          <span className="lw-console-total-value" data-total={c.key}>
            {totalOf(c, total.values[c.key], locale)}
          </span>
        </td>
      ))}
      {tail === 0 ? null : <td />}
    </tr>
  );
}

/** The header row: the select-page cell, one sortable and resizable header per shown column, then the row menu header. A total at the top is under it. */
function GridHead<R>({ rows, total, ...parts }: GridParts<R> & { rows: R[]; total: ReactNode }): ReactNode {
  const { props, t, layout, selection } = parts;
  return (
    <thead>
      <tr>
        {selection !== null ? <SelectPageCell rows={rows} rowKey={props.rowKey} selection={selection} t={t} /> : null}
        {layout.shown.map((c) => (
          <HeadCell key={c.key} c={c} {...parts} />
        ))}
        {props.rowActions !== undefined ? <RowActionsHead t={t} /> : null}
      </tr>
      {total}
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
  const { onRowClick, onRowDoubleClick, selectedRowId } = props;
  const link = onRowClick !== undefined || onRowDoubleClick !== undefined;
  return (
    <tbody data-stale={stale ? 'true' : undefined}>
      {rows.map((row) => {
        const id = props.rowKey(row);
        const open = selectedRowId === id;
        return (
          <tr
            key={id}
            onClick={onRowClick ? () => onRowClick(row) : undefined}
            onDoubleClick={onRowDoubleClick ? () => onRowDoubleClick(row) : undefined}
            className={link ? 'lw-console-row-link' : undefined}
            data-open={open ? 'true' : undefined}
            aria-current={open ? 'true' : undefined}
            aria-selected={selection !== null ? selection.has(id) : undefined}
          >
            {selection !== null ? <SelectRowCell row={row} id={id} selection={selection} t={t} /> : null}
            {layout.shown.map((c) => (
              <td key={c.key} className={numeric(c) ? 'lw-console-cell-end' : undefined} data-kind={c.kind}>
                {cellOf(c, row, t, timeZone)}
              </td>
            ))}
            {props.rowActions !== undefined ? <RowActionsCell actions={props.rowActions(row)} t={t} /> : null}
          </tr>
        );
      })}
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

/** The state of the table for a stylesheet and a test. */
function stateOf<R>(data: GridData<R>): 'loading' | 'error' | 'empty' | 'ready' {
  if (data.firstLoad) return 'loading';
  if (data.rows.length > 0) return 'ready';
  if (data.error) return 'error';
  return data.loading ? 'ready' : 'empty';
}

/** The table in its scroll box, with the column widths of the width rules. The header casts a shadow on rows that scroll under it. */
export function GridTable<R>({ data, ...parts }: GridParts<R> & { data: GridData<R> }): ReactNode {
  const { props, layout, selection } = parts;
  const [scrolled, setScrolled] = useState(false);
  const actions = props.rowActions !== undefined;
  const sizing = useColumnSizing(layout, (selection !== null ? SELECT_WIDTH : 0) + (actions ? ACTIONS_WIDTH : 0), data.firstLoad ? undefined : props.totalRow?.values);
  const total = props.totalRow === undefined || data.firstLoad ? null : <TotalRow total={props.totalRow} columns={layout.shown} lead={selection !== null ? 1 : 0} tail={actions ? 1 : 0} />;
  const foot = props.totalRow?.at === 'foot';
  return (
    <div className="lw-console-scroll" ref={sizing.box} data-scrolled={scrolled ? 'true' : undefined} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}>
      <table
        className="lw-console-table"
        aria-label={props.label}
        aria-busy={data.loading ? 'true' : undefined}
        data-state={stateOf(data)}
        style={{ tableLayout: 'fixed', width: sizing.total === null ? '100%' : `${sizing.total}px` }}
      >
        <colgroup>
          {selection !== null ? <col className="lw-console-select" style={{ width: `${SELECT_WIDTH}px` }} /> : null}
          {layout.shown.map((c) => (
            <col key={c.key} data-key={c.key} style={{ width: `${sizing.widths.get(c.key) ?? 0}px` }} />
          ))}
          {actions ? <col className="lw-console-row-actions" style={{ width: `${ACTIONS_WIDTH}px` }} /> : null}
        </colgroup>
        <GridHead {...parts} rows={data.rows} total={foot ? null : total} />
        {data.firstLoad ? <SkeletonBody {...parts} /> : <GridBody {...parts} rows={data.rows} stale={data.refetching} />}
        {foot && total !== null ? <tfoot>{total}</tfoot> : null}
      </table>
    </div>
  );
}

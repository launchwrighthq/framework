// The props and the row types of the DataGrid.
import type { DateRangePreset, SelectOption } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { BulkAction } from './bulk-bar.tsx';
import type { CellKind } from './cell-format.mts';
import type { CellOptions } from './cells.tsx';
import type { RowAction } from './grid-row-actions.tsx';
import type { GridSort, GridState } from './grid-state.mts';
import type { ConsoleIconName } from './icons.tsx';

export interface GridColumn<R> {
  key: string;
  label: string;
  /** The cell. Default: the cell of `kind`, else the text of `row[key]`. A text result cuts on one line. */
  render?: (row: R) => ReactNode;
  /** How the cell shows `row[key]`: `number`, `percent`, `money`, `date`, `relative`, `copy`, `link`, `status` and more. */
  kind?: CellKind;
  /** The options of the cell kind: currency, link target, status tone, digits, time zone. */
  cell?: CellOptions<R>;
  sortable?: boolean;
  hidden?: boolean;
  /** The default width in pixels. Absent: the column shares the free width. */
  width?: number;
  /** The narrowest width. Default: the minimum of the kind, and never less than the header. */
  minWidth?: number;
  grow?: boolean;
  /** Explains the column in a tooltip on an info icon in its header. */
  hint?: string;
}

/**
 * How a filter picks its value. `chips` draws segmented chips, for two to four choices; `select` a
 * select, for more. The other types open a panel under their trigger.
 */
export type GridFilterType = 'text' | 'select' | 'chips' | 'multi' | 'date-range' | 'number-range' | 'boolean';

export interface GridFilter {
  /** The key in the URL and in the query. A `date-range` and a `number-range` use `<key>From` and `<key>To`. */
  key: string;
  label: string;
  type: GridFilterType;
  /** An empty choice (`''`) means no filter, and a `select` without one gets the row "Any". A value of a `multi` holds no comma. */
  options?: SelectOption[];
  /** The ready ranges of a `date-range` filter. Default: today to 90 days, this month and last month. */
  presets?: readonly DateRangePreset[];
  min?: number;
  max?: number;
  /** A line under the two fields of a `number-range` filter, such as "Whole numbers from 0." */
  hint?: string;
}

/** The row of the totals. It stays on screen while the rows scroll, outside the sort and the pages. */
export interface GridTotalRow {
  /** The text at the start of the row, such as "Total of 318 clients". */
  label: ReactNode;
  /** The totals by column key. A number shows as the `kind` of its column does. */
  values: Readonly<Record<string, ReactNode>>;
  /** `top` (default) pins the row under the header, `foot` at the end of the table. */
  at?: 'top' | 'foot';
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
  label: string;
  columns: GridColumn<R>[];
  rowKey: (row: R) => string;
  filters?: GridFilter[];
  /** The noun of a search box, for example `users`: placeholder "Search users", URL key `q`. */
  search?: string;
  paging?: 'offset' | 'cursor';
  pageSizes?: number[];
  defaultPageSize?: number;
  defaultSort?: GridSort | null;
  /** A prefix for the URL keys, for two grids on one page. */
  prefix?: string;
  onRowClick?: (row: R) => void;
  /** Runs on a double click. The two clicks of it also run `onRowClick`. Keep a keyboard way to the same action. */
  onRowDoubleClick?: (row: R) => void;
  /** The key of the row that is open, for example in a drawer. The grid marks it. */
  selectedRowId?: string | null;
  totalRow?: GridTotalRow;
  density?: 'normal' | 'compact';
  /** Takes the rest of the viewport height, and the rows scroll inside the grid. A window under 640 px keeps the page scroll. */
  fill?: boolean;
  /** `change` (default) reads after each filter change. `apply` waits for the "Apply" button. The search box never waits. */
  filterMode?: 'change' | 'apply';
  /** A control of the page after the filters. The page keeps its value, for example in `refreshKey`. */
  filterSlot?: ReactNode;
  toolbar?: ReactNode;
  /** Actions on the selected rows. An action the operator may not run is left out; with none left, rows have no check box. */
  bulkActions?: readonly BulkAction<R>[];
  /** The items of the row menu. The grid adds a 48 px end column with a kebab button. */
  rowActions?: (row: R) => readonly RowAction[];
  /** No toolbar, no pager and no saved layout: every row shows. For a table of fewer than 25 rows. */
  plain?: boolean;
  emptyText?: string;
  emptyIcon?: ConsoleIconName;
  /** The sentence under the empty text of a table with no filter: what a row is and how one starts. */
  emptyDescription?: string;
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
  error?: Error | null;
  onRetry?: () => void;
  source?: never;
}

export type DataGridProps<R> = DataGridSourceProps<R> | DataGridRowsProps<R>;

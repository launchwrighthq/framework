import { Button, Chip } from '@launchwrighthq/ui/react';
import { action, boolean, defineStory, json, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useMemo } from 'react';
import type { BulkAction } from '../bulk-bar.tsx';
import { useConsole } from '../context.tsx';
import { DataGrid } from '../data-grid.tsx';
import type { RowAction } from '../grid-row-actions.tsx';
import type { GridSort } from '../grid-state.mts';
import type { GridColumn, GridFilter, GridTotalRow } from '../grid-types.mts';
import type { ConsoleIconName } from '../icons.tsx';
import { ALL_FILTERS, COLUMNS, FILTERS, type Invoice, INVOICES, MANY_COLUMNS, withCells } from './grid-samples.mts';
import { StoryConsole } from './story-console.tsx';

interface DataGridStoryProps {
  id: string;
  label: string;
  columns: GridColumn<Invoice>[];
  rows: Invoice[];
  loading: boolean;
  error: string;
  search: string;
  filters: GridFilter[];
  filterMode: 'change' | 'apply';
  filterSlot: string;
  toolbar: string;
  pageSizes: number[];
  defaultPageSize: number;
  defaultSort: GridSort | null;
  prefix: string;
  selectedRowId: string;
  totalRow: GridTotalRow | null;
  density: 'normal' | 'compact';
  fill: boolean;
  plain: boolean;
  emptyText: string;
  emptyIcon: ConsoleIconName;
  emptyDescription: string;
  emptyAction: string;
  bulk: boolean;
  menu: boolean;
  at: string;
  onRowClick: (row: Invoice) => void;
  onRowDoubleClick: (row: Invoice) => void;
  onRetry: () => void;
}

type Tell = (message: string) => void;

function bulkActions(tell: Tell): BulkAction<Invoice>[] {
  return [
    { id: 'send', label: 'Send', icon: 'send', run: () => undefined },
    {
      id: 'void',
      label: 'Void',
      danger: true,
      confirm: (rows) => ({ title: 'Void these invoices?', body: `${rows.length} invoices lose their open amount.`, confirmLabel: 'Void', danger: true }),
      run: (rows) => tell(`The sample voids ${rows.length} invoices.`),
    },
  ];
}

function rowActions(row: Invoice, tell: Tell): RowAction[] {
  return [
    {
      id: 'remind',
      label: 'Send a reminder',
      tip: 'The client gets an email.',
      ...(row.status === 'paid' ? { unavailable: 'The invoice is paid.' } : {}),
      run: () => tell(`Reminder for ${row.id}.`),
    },
    { id: 'download', label: 'Download', run: () => tell(`Download of ${row.id}.`) },
    {
      id: 'void',
      label: 'Void',
      danger: true,
      confirm: { title: `Void ${row.id}?`, body: 'The client owes nothing for it.', confirmLabel: 'Void', danger: true },
      run: () => tell(`${row.id} is void.`),
    },
  ];
}

function InvoiceGrid(props: DataGridStoryProps): ReactNode {
  const { toasts } = useConsole();
  const columns = useMemo(() => withCells(props.columns), [props.columns]);
  const tell: Tell = (message) => void toasts.push({ message, tone: 'info' });
  return (
    <DataGrid
      id={props.id}
      label={props.label}
      columns={columns}
      rows={props.loading ? undefined : props.rows}
      rowKey={(row) => row.id}
      error={props.error === '' ? null : new Error(props.error)}
      onRetry={props.onRetry}
      filters={props.filters}
      filterMode={props.filterMode}
      filterSlot={props.filterSlot === '' ? undefined : <Chip label={props.filterSlot} />}
      toolbar={
        props.toolbar === '' ? undefined : (
          <Button size="sm" variant="secondary">
            {props.toolbar}
          </Button>
        )
      }
      pageSizes={props.pageSizes}
      defaultPageSize={props.defaultPageSize}
      defaultSort={props.defaultSort}
      prefix={props.prefix}
      selectedRowId={props.selectedRowId === '' ? null : props.selectedRowId}
      density={props.density}
      fill={props.fill}
      plain={props.plain}
      emptyText={props.emptyText}
      emptyIcon={props.emptyIcon}
      emptyDescription={props.emptyDescription}
      emptyAction={props.emptyAction === '' ? undefined : <Button size="sm">{props.emptyAction}</Button>}
      bulkActions={props.bulk ? bulkActions(tell) : []}
      onRowClick={props.onRowClick}
      onRowDoubleClick={props.onRowDoubleClick}
      {...(props.search === '' ? {} : { search: props.search })}
      {...(props.totalRow === null ? {} : { totalRow: props.totalRow })}
      {...(props.menu ? { rowActions: (row: Invoice) => rowActions(row, tell) } : {})}
    />
  );
}

function DataGridStory(props: DataGridStoryProps): ReactNode {
  return (
    <StoryConsole key={props.at} at={props.at}>
      <InvoiceGrid {...props} />
    </StoryConsole>
  );
}

const TOTALS: GridTotalRow = { label: 'Total of 24 invoices', values: { total: INVOICES.reduce((sum, row) => sum + row.total, 0) } };

export const dataGridStories: Story[] = [
  defineStory<unknown>({
    id: 'data-grid',
    group: 'Grid',
    component: DataGrid,
    render: DataGridStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about:
      'The table of the console, with a search, filters, a sort, pages, a row selection and a row menu. The state is in the URL, and the column layout and the page size are saved per operator. This story gives every row in rows. With source in its place, the server pages the rows.',
    controls: {
      id: text('invoices', { about: 'The grid id. The preference grid.<id> holds the saved column layout.' }),
      label: text('Invoices', { about: 'The name of the table for assistive technology.' }),
      columns: json(COLUMNS, {
        type: 'GridColumn<R>[]',
        about: 'The columns: key, label, kind, cell, sortable, hidden, width, minWidth and hint. The sample adds the status tones and a fixed clock.',
      }),
      rows: json(INVOICES, { type: 'readonly R[] | undefined', about: 'Every row. The grid filters, sorts and pages them.' }),
      loading: boolean(false, { about: 'Of the sample: rows is undefined, so the first load shows.' }),
      error: text('', { type: 'Error | null', about: 'A failed read. The sample makes an Error of the text. Rows of an earlier read stay on screen.' }),
      search: text('invoices', { about: 'The noun of the search box. Without it there is no search box.' }),
      filters: json(FILTERS, {
        type: 'GridFilter[]',
        about: 'The filters: key, label, type and options. The types are text, select, chips, multi, date-range, number-range and boolean.',
      }),
      filterMode: select(['change', 'apply'], 'change', { about: 'apply waits for the Apply button. The search box never waits.' }),
      filterSlot: text('', { type: 'ReactNode', about: 'A control of the page after the filters. The sample puts the text in a chip.' }),
      toolbar: text('', { type: 'ReactNode', about: 'The controls beside the column menu. The sample puts the text on a button.' }),
      pageSizes: json([5, 10, 25], { type: 'number[]', about: 'The choices of rows per page. Default 10, 25, 50 and 100.' }),
      defaultPageSize: number(5, {
        min: 1,
        max: 100,
        about: 'The rows of a page before the operator picks a size. Default: the first of pageSizes, or 25 without pageSizes.',
      }),
      defaultSort: json(null, { type: 'GridSort | null', about: 'The first sort: the key of a sortable column, and dir, which is asc or desc.' }),
      prefix: text('', { about: 'A prefix of the URL keys, for two grids on one page.' }),
      selectedRowId: text('', { type: 'string | null', about: 'The key of the row that is open, for example in a drawer. The grid marks it.' }),
      totalRow: json(null, { type: 'GridTotalRow', about: 'The row of totals: label, values by column key, and at, which is top or foot.' }),
      density: select(['normal', 'compact'], 'normal', { about: 'The height of the rows.' }),
      fill: boolean(false, { about: 'Takes the rest of the window height, and the rows scroll inside the grid. It needs a window of 640 px or more.' }),
      plain: boolean(false, { about: 'No toolbar, no pager and no saved layout. Every row shows.' }),
      emptyText: text('No invoices yet.', { about: 'The title of an empty grid with no filter.' }),
      emptyIcon: select(['receipt', 'inbox', 'file-text', 'users'], 'receipt', { type: 'ConsoleIconName', about: 'The icon of the empty grid.' }),
      emptyDescription: text('An invoice shows here when you send it to a client.', { about: 'The sentence under the empty title.' }),
      emptyAction: text('Create an invoice', { type: 'ReactNode', about: 'The next step of an empty grid. The sample puts the text on a button.' }),
      bulk: boolean(false, { about: 'Of the sample: gives the grid two bulkActions, so each row gets a check box.' }),
      menu: boolean(false, { about: 'Of the sample: gives the grid rowActions, so each row gets a menu.' }),
      at: text('/', { about: 'Of the sample: the URL that the grid starts on. It holds the page, the sort and the filters.' }),
      onRowClick: action('onRowClick', { about: 'Called with the row on a click.' }),
      onRowDoubleClick: action('onRowDoubleClick', { about: 'Called with the row on a double click, after two calls of onRowClick.' }),
      onRetry: action('onRetry', { about: 'Called by the Try again button of a failed read.' }),
    },
    presets: {
      loading: { loading: true },
      empty: { rows: [] },
      failed: { loading: true, error: 'The service does not answer.' },
      'failed with old rows': { error: 'The service does not answer.' },
      filtered: { at: '/?status=overdue' },
      'no match': { at: '/?q=nobody' },
      'every filter type': { filters: ALL_FILTERS, at: '/?status=paid,overdue&totalFrom=200' },
      'apply button': { filters: ALL_FILTERS, filterMode: 'apply' },
      'sorted, page 2': { at: '/?sort=-total&page=2' },
      'bulk actions': { bulk: true },
      'row menu': { menu: true },
      'open row': { selectedRowId: 'INV-1046' },
      totals: { totalRow: TOTALS },
      'totals at the foot': { totalRow: { ...TOTALS, at: 'foot' } },
      'many columns': { columns: MANY_COLUMNS },
      compact: { density: 'compact', defaultPageSize: 10 },
      plain: { plain: true, rows: INVOICES.slice(0, 6) },
      'with page controls': { filterSlot: 'This year', toolbar: 'Export' },
    },
  }),
];

import { action, defineStory, json, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useMemo } from 'react';
import { ConsoleApiError, type Query } from '../client.mts';
import { EndpointGrid } from '../endpoint-grid.tsx';
import type { GridColumn, GridFilter } from '../grid-types.mts';
import { COLUMNS, FILTERS, type Invoice, invoicePage, withCells } from './grid-samples.mts';
import { type StoryAnswer, StoryConsole } from './story-console.tsx';

const PATH = '/invoices';

interface EndpointGridStoryProps {
  module: string;
  path: string;
  query: Query;
  id: string;
  label: string;
  columns: GridColumn<Invoice>[];
  search: string;
  filters: GridFilter[];
  paging: 'offset' | 'cursor';
  defaultPageSize: number;
  refreshMs: number;
  refreshKey: string;
  emptyText: string;
  outcome: 'rows' | 'empty' | 'failed' | 'waits';
  onRowClick: (row: Invoice) => void;
}

function answerOf({ outcome, paging }: EndpointGridStoryProps): StoryAnswer {
  return ({ path, query }) => {
    if (path !== PATH) return undefined;
    if (outcome === 'waits') return new Promise<never>(() => undefined);
    if (outcome === 'failed') throw new ConsoleApiError(503, 'billing.down', 'The service does not answer.', {}, `/v1/console${PATH}`);
    return outcome === 'empty' ? { rows: [], total: 0 } : invoicePage(query, paging);
  };
}

function EndpointGridStory(props: EndpointGridStoryProps): ReactNode {
  const columns = useMemo(() => withCells(props.columns), [props.columns]);
  return (
    <StoryConsole key={`${props.outcome} ${props.paging}`} answer={answerOf(props)}>
      <EndpointGrid<Invoice>
        module={props.module}
        path={props.path}
        query={props.query}
        id={props.id}
        label={props.label}
        columns={columns}
        rowKey={(row) => row.id}
        filters={props.filters}
        paging={props.paging}
        pageSizes={[5, 10, 25]}
        defaultPageSize={props.defaultPageSize}
        refreshMs={props.refreshMs === 0 ? null : props.refreshMs}
        refreshKey={props.refreshKey}
        emptyText={props.emptyText}
        onRowClick={props.onRowClick}
        {...(props.search === '' ? {} : { search: props.search })}
      />
    </StoryConsole>
  );
}

export const endpointGridStories: Story[] = [
  defineStory<unknown>({
    id: 'endpoint-grid',
    group: 'Grid',
    component: EndpointGrid,
    render: EndpointGridStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about:
      'A DataGrid over one console endpoint. It sends the page, the sort, the search and the filters as the query, and takes every other prop of the DataGrid. An endpoint that does not exist shows a notice with the name of its module. The sample answers in the page.',
    controls: {
      module: text('billing', { about: 'The module that gives the endpoint, for the notice of a missing endpoint.' }),
      path: text(PATH, { about: 'The path under /v1/console. The sample answers /invoices only.' }),
      query: json({}, { type: 'Query', about: 'More query keys, which the operator cannot change.' }),
      id: text('invoices', { about: 'The grid id, for the saved column layout.' }),
      label: text('Invoices', { about: 'The name of the table for assistive technology.' }),
      columns: json(COLUMNS, { type: 'GridColumn<R>[]', about: 'The columns of the grid.' }),
      search: text('invoices', { about: 'The noun of the search box. The query gets its text as q.' }),
      filters: json(FILTERS, { type: 'GridFilter[]', about: 'The filters. The query gets each one under its key.' }),
      paging: select(['offset', 'cursor'], 'offset', { about: 'offset reads page and total. cursor reads nextCursor and shows First page and Next page.' }),
      defaultPageSize: number(5, { min: 1, max: 25, about: 'The rows of a page before the operator picks a size.' }),
      refreshMs: number(0, {
        min: 0,
        max: 60_000,
        step: 1000,
        type: 'number | null',
        about: 'Reads again on this interval, in milliseconds. The sample gives null for 0, which is no interval.',
      }),
      refreshKey: text('', { about: 'A change reads again while the old rows stay dimmed.' }),
      emptyText: text('No invoices yet.', { about: 'The title of an empty grid with no filter.' }),
      outcome: select(['rows', 'empty', 'failed', 'waits'], 'rows', { about: 'Of the sample: what the endpoint answers.' }),
      onRowClick: action('onRowClick', { about: 'Called with the row on a click.' }),
    },
    presets: {
      'cursor paging': { paging: 'cursor' },
      'fixed query': { query: { status: 'overdue' }, filters: [], label: 'Overdue invoices' },
      loading: { outcome: 'waits' },
      empty: { outcome: 'empty' },
      failed: { outcome: 'failed' },
      'missing endpoint': { path: '/reminders' },
    },
  }),
];

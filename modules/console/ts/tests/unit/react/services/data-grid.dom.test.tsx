// DataGrid: the state in the URL drives the source, and each control writes the URL.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FactsProvider } from '@launchwrighthq/ui/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, DataGrid, EndpointGrid, formatCell, type GridPage, type GridQuery, KIND_MIN_WIDTH } from '../../../../src/react/index.mts';
import { HEADER_PADDING, headerEstimate } from '../../../../src/react/services/grid-widths.mts';
import { fakeApi, meOf, preferenceRoutes, type Route, WithConsole } from '../../../support/dom.tsx';

const restores: Array<() => void> = [];
afterEach(() => {
  cleanup();
  for (const restore of restores.splice(0)) restore();
});

interface Row {
  id: string;
  name: string;
  email: string;
}

const ROWS: Row[] = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: `Name ${i}`, email: `u${i}@example.org` }));

function mount(path: string, opts: { paging?: 'offset' | 'cursor'; routes?: Route[] } = {}) {
  const queries: GridQuery[] = [];
  const source = async (q: GridQuery): Promise<GridPage<Row>> => {
    queries.push(q);
    const start = (q.page - 1) * q.pageSize;
    return opts.paging === 'cursor'
      ? { rows: ROWS.slice(0, 2), nextCursor: q.cursor === null ? 'c2' : null }
      : { rows: ROWS.slice(start, start + q.pageSize), total: ROWS.length };
  };
  const history = createMemoryHistory(path);
  const api = fakeApi([...(opts.routes ?? []), preferenceRoutes]);
  render(
    <WithConsole me={meOf(['console.enter'])} client={api.client} history={history}>
      <DataGrid<Row>
        id="people"
        label="People"
        source={source}
        rowKey={(r) => r.id}
        paging={opts.paging ?? 'offset'}
        pageSizes={[10, 25]}
        filters={[
          { key: 'q', label: 'Search', type: 'text' },
          { key: 'state', label: 'State', type: 'select', options: [{ value: '', label: 'Any' }, { value: 'open', label: 'Open' }] },
        ]}
        columns={[
          { key: 'name', label: 'Name', sortable: true },
          { key: 'email', label: 'Email' },
          { key: 'id', label: 'Id', hidden: true },
        ]}
      />
    </WithConsole>,
  );
  return { queries, history, api };
}

const search = (history: ReturnType<typeof createMemoryHistory>): Record<string, string> => Object.fromEntries(new URLSearchParams(history.location().search));

describe('DataGrid', () => {
  it('never shows the empty state between the saved page size and the first read', async () => {
    const seen: Array<string | null> = [];
    const observer = new MutationObserver((records) => seen.push(...records.map((r) => r.oldValue)));
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-state'], attributeOldValue: true });
    restores.push(() => observer.disconnect());
    mount('/people');
    await screen.findByText('Name 0');
    expect(seen).toContain('loading');
    expect(seen).not.toContain('empty');
  });

  it('reads its first query from the URL', async () => {
    const { queries } = mount('/people?page=2&size=25&sort=-name&state=open&q=ann');
    await screen.findByRole('table', { name: 'People' });
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries[0]).toEqual({ page: 2, pageSize: 25, sort: { key: 'name', dir: 'desc' }, cursor: null, filters: { q: 'ann', state: 'open' } });
    expect(screen.getByRole('columnheader', { name: /Name/ }).getAttribute('aria-sort')).toBe('descending');
    expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('ann');
  });

  it('writes sort, page and filters to the URL and reads again', async () => {
    const { queries, history } = mount('/people');
    expect(await screen.findByText('1 to 10 of 30')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(search(history)).toEqual({ page: '2' }));
    await waitFor(() => expect(queries.at(-1)?.page).toBe(2));
    expect(await screen.findByText('Name 10')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    await waitFor(() => expect(search(history)).toEqual({ sort: 'name' }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ page: 1, sort: { key: 'name', dir: 'asc' } }));

    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'open' } });
    await waitFor(() => expect(search(history)).toEqual({ sort: 'name', state: 'open' }));
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'bo' } });
    await waitFor(() => expect(search(history)).toEqual({ sort: 'name', state: 'open', q: 'bo' }));
    await waitFor(() => expect(queries.at(-1)?.filters).toEqual({ state: 'open', q: 'bo' }));
  });

  it('keeps the filter state in the URL entry, so the Back button does not fill up', async () => {
    const { history } = mount('/people');
    await screen.findByText('1 to 10 of 30');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'a' } });
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'ab' } });
    await waitFor(() => expect(search(history)).toEqual({ q: 'ab' }));
    expect(history.entries).toHaveLength(1);
  });

  it('pages with a cursor', async () => {
    const { history, queries } = mount('/people', { paging: 'cursor' });
    const next = await screen.findByRole('button', { name: 'Next page' });
    await waitFor(() => expect((next as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(next);
    await waitFor(() => expect(search(history)).toEqual({ cursor: 'c2' }));
    await waitFor(() => expect(queries.at(-1)?.cursor).toBe('c2'));
    fireEvent.click(screen.getByRole('button', { name: 'First page' }));
    await waitFor(() => expect(search(history)).toEqual({}));
  });

  it('shows the row range and moves to a page from its button', async () => {
    const { history } = mount('/people');
    await screen.findByText('1 to 10 of 30');
    const pager = screen.getByRole('navigation', { name: 'People' });
    expect(within(pager).getAllByRole('button', { name: /^Page \d$/ }).map((b) => b.textContent)).toEqual(['1', '2', '3']);
    expect(within(pager).getByRole('button', { name: 'Page 1' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(pager).getByRole('button', { name: 'Page 3' }));
    await waitFor(() => expect(search(history)).toEqual({ page: '3' }));
    expect(await screen.findByText('21 to 30 of 30')).toBeTruthy();
    expect((within(pager).getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the filter names and opens the column menu inside the toolbar', async () => {
    mount('/people');
    await screen.findByRole('table', { name: 'People' });
    expect((screen.getByLabelText('Search') as HTMLInputElement).placeholder).toBe('Search');
    expect(screen.getByLabelText('State').tagName).toBe('SELECT');
    const toggle = screen.getByRole('button', { name: 'Columns' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('list', { name: 'Columns' });
    expect(menu.closest('.lw-console-grid-toolbar')).not.toBeNull();
    expect(within(menu).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label') ?? (c as HTMLInputElement).labels?.[0]?.textContent)).toEqual(['Name', 'Email', 'Id']);
  });

  it('saves the column layout per operator', async () => {
    const { api } = mount('/people');
    const table = await screen.findByRole('table', { name: 'People' });
    expect(within(table).queryByRole('columnheader', { name: 'Id' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Id' }));
    expect(await within(table).findByRole('columnheader', { name: 'Id' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Email, place 2' }), { key: 'ArrowDown' });
    await waitFor(() => expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Id', 'Email']));
    const puts = api.calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/grid.people');
    expect(puts.at(-1)?.body).toEqual({ value: { order: ['name', 'id', 'email'], hidden: [] } });
  });

  it('applies the saved layout of the operator on the next mount', async () => {
    const saved = { order: ['email', 'id', 'name'], hidden: ['name'], widths: { email: 240 } };
    mount('/people', { routes: [(c) => (c.method === 'GET' && c.path === '/preferences/grid.people' ? { body: { key: 'grid.people', value: saved } } : undefined)] });
    const table = await screen.findByRole('table', { name: 'People' });
    await waitFor(() => expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Email', 'Id']));
    expect(table.querySelector('col[data-key="email"]')?.getAttribute('style')).toBe('width: 240px;');
  });

  it('saves a column width from the columns menu and never sizes it below its header', async () => {
    const { api } = mount('/people');
    const table = await screen.findByRole('table', { name: 'People' });
    expect(table.querySelector('col[data-key="email"]')?.getAttribute('style')).toBe(`width: ${KIND_MIN_WIDTH.text}px;`);
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const width = screen.getByRole('spinbutton', { name: 'Width of Email in pixels' });
    fireEvent.change(width, { target: { value: '20' } });
    fireEvent.blur(width);
    // jsdom lays out nothing, so the header minimum is the estimate of "Email" plus the padding.
    await waitFor(() => expect(table.querySelector('col[data-key="email"]')?.getAttribute('style')).toBe(`width: ${headerEstimate('Email') + HEADER_PADDING}px;`));
    expect(table.style.tableLayout).toBe('fixed');
    const puts = api.calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/grid.people');
    expect(puts.at(-1)?.body).toEqual({ value: { order: ['name', 'email', 'id'], hidden: ['id'], widths: { email: 48 } } });
    fireEvent.click(screen.getByRole('button', { name: 'Restore the default columns' }));
    await waitFor(() => expect(table.querySelector('col[data-key="email"]')?.getAttribute('style')).toBe(`width: ${KIND_MIN_WIDTH.text}px;`));
  });

  it('resizes a column by a drag on the edge of its header and saves on release', async () => {
    const { api } = mount('/people');
    const table = await screen.findByRole('table', { name: 'People' });
    const edge = table.querySelector('[data-resize="name"]') as HTMLElement;
    fireEvent.pointerDown(edge, { clientX: 100 });
    fireEvent.pointerMove(document, { clientX: 140 });
    await waitFor(() => expect(table.querySelector('col[data-key="name"]')?.getAttribute('style')).toBe('width: 200px;'));
    fireEvent.pointerUp(document, { clientX: 140 });
    await waitFor(() => {
      const puts = api.calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/grid.people');
      expect(puts.at(-1)?.body).toEqual({ value: { order: ['name', 'email', 'id'], hidden: ['id'], widths: { name: 200 } } });
    });
  });
});

interface Order {
  id: string;
  total: string;
  currency: string;
  share: number;
  state: string;
  paid: boolean;
}

function mountOrders(source: (q: GridQuery) => Promise<GridPage<Order>>) {
  const api = fakeApi([preferenceRoutes]);
  render(
    <WithConsole me={meOf(['console.enter'])} client={api.client} history={createMemoryHistory('/orders')}>
      <DataGrid<Order>
        id="orders"
        label="Orders"
        source={source}
        rowKey={(r) => r.id}
        columns={[
          { key: 'id', label: 'Id', kind: 'id' },
          { key: 'total', label: 'Total', kind: 'money', cell: { currency: (r) => r.currency, locale: 'en-US' } },
          { key: 'share', label: 'Share', kind: 'percent', cell: { locale: 'en-US' } },
          { key: 'state', label: 'State', kind: 'status', cell: { tone: (v) => (v === 'paid' ? 'success' : 'neutral') } },
          { key: 'paid', label: 'Paid', kind: 'boolean' },
        ]}
      />
    </WithConsole>,
  );
}

describe('DataGrid cells and states', () => {
  it('renders each cell kind and aligns the numbers to the end', async () => {
    mountOrders(async () => ({ rows: [{ id: '0190f0f0-aaaa-7000', total: '12.5', currency: 'EUR', share: 0.25, state: 'paid', paid: true }], total: 1 }));
    const cells = await waitFor(() => {
      const found = screen.getAllByRole('cell');
      expect(found).toHaveLength(5);
      return found;
    });
    expect(cells.map((c) => c.textContent)).toEqual(['0190…7000', '€12.50', '25.0%', 'paid', 'Yes']);
    expect(cells[1]?.className).toBe('lw-console-cell-end');
    expect(cells[3]?.querySelector('.lw-status-badge')?.getAttribute('data-tone')).toBe('success');
  });

  it('copies from a copy cell without a click on the row', async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
    restores.push(() => Reflect.deleteProperty(navigator, 'clipboard'));
    const opened: string[] = [];
    render(
      <WithConsole me={meOf(['console.enter'])} client={fakeApi([preferenceRoutes]).client} history={createMemoryHistory('/keys')}>
        <DataGrid<Row>
          id="keys"
          label="Keys"
          source={async () => ({ rows: ROWS.slice(0, 1), total: 1 })}
          rowKey={(r) => r.id}
          onRowClick={(r) => opened.push(r.id)}
          columns={[{ key: 'email', label: 'Email', kind: 'copy' }]}
        />
      </WithConsole>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(copied).toEqual(['u0@example.org']));
    expect(opened).toEqual([]);
    fireEvent.click(screen.getByRole('cell'));
    expect(opened).toEqual(['r0']);
  });

  it('draws the kit table placeholder with one row per row of the page until the first answer', async () => {
    let answer: (page: GridPage<Order>) => void = () => undefined;
    mountOrders(() => new Promise((resolve) => (answer = resolve)));
    const table = await screen.findByRole('table', { name: 'Orders' });
    expect(table.getAttribute('data-state')).toBe('loading');
    // The grid names no page sizes, so its page holds 25 rows.
    const rows = table.querySelectorAll('tbody.lw-table-skeleton > tr');
    expect(rows).toHaveLength(25);
    const cells = [...(rows[0]?.querySelectorAll('td.lw-table-skeleton__cell') ?? [])];
    expect(cells).toHaveLength(table.querySelectorAll('thead th').length);
    expect(cells.map((td) => td.classList.contains('lw-table-skeleton__cell--end'))).toEqual([...table.querySelectorAll('thead th')].map((th) => th.classList.contains('lw-console-cell-end')));
    expect(cells.every((td) => td.querySelector('.lw-skeleton.lw-table-skeleton__bar') !== null)).toBe(true);
    expect(table.textContent).not.toContain('Loading');
    expect(screen.queryByRole('navigation', { name: 'Orders' })).toBeNull();
    await act(async () => answer({ rows: [], total: 0 }));
    expect(table.getAttribute('data-state')).toBe('empty');
    expect(table.querySelector('.lw-table-skeleton')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('No rows.');
  });

  it('keeps the old rows faded under a progress bar while it reads again', async () => {
    let calls = 0;
    let answer: (page: GridPage<Order>) => void = () => undefined;
    const first: Order = { id: 'o1', total: '1', currency: 'EUR', share: 0, state: 'paid', paid: true };
    mountOrders(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve({ rows: [first], total: 1 }) : new Promise((resolve) => (answer = resolve));
    });
    const table = await screen.findByRole('table', { name: 'Orders' });
    await waitFor(() => expect(table.getAttribute('data-state')).toBe('ready'));
    fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: '50' } });
    await waitFor(() => expect(table.querySelector('tbody')?.getAttribute('data-stale')).toBe('true'));
    expect(screen.getByRole('progressbar', { name: 'Loading the rows' })).toBeTruthy();
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    await act(async () => answer({ rows: [first], total: 1 }));
    expect(table.querySelector('tbody')?.getAttribute('data-stale')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('shows the error with a retry that reads again', async () => {
    let calls = 0;
    mountOrders(async () => {
      calls += 1;
      if (calls === 1) throw new Error('timeout');
      return { rows: [], total: 0 };
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The rows could not load: timeout');
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(calls).toBe(2);
  });
});

describe('DataGrid with rows', () => {
  function mountRows(rows: readonly Row[] | undefined, plain: boolean, path = '/rows') {
    const history = createMemoryHistory(path);
    render(
      <WithConsole me={meOf(['console.enter'])} client={fakeApi([preferenceRoutes]).client} history={history}>
        <DataGrid<Row>
          id="rows"
          label="Rows"
          rows={rows}
          plain={plain}
          search="people"
          pageSizes={[10, 25]}
          emptyText="Nobody here."
          rowKey={(r) => r.id}
          columns={[
            { key: 'name', label: 'Name', sortable: true },
            { key: 'email', label: 'Email' },
          ]}
        />
      </WithConsole>,
    );
    return { history };
  }

  it('shows every row with no toolbar and no pager when plain', async () => {
    mountRows(ROWS, true);
    const table = await screen.findByRole('table', { name: 'Rows' });
    expect(within(table).getAllByRole('row')).toHaveLength(ROWS.length + 1);
    expect(document.querySelector('.lw-console-grid-toolbar')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Rows' })).toBeNull();
  });

  it('pages, sorts and searches the rows on the client', async () => {
    const { history } = mountRows(ROWS, false, '/rows?sort=-name&q=u2');
    const table = await screen.findByRole('table', { name: 'Rows' });
    // u2, u20 to u29: eleven rows, sorted by name descending with numbers in number order.
    expect(await screen.findByText('1 to 10 of 11')).toBeTruthy();
    expect(within(table).getAllByRole('row')[1]?.textContent).toContain('Name 29');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(search(history)).toEqual({ sort: '-name', q: 'u2', page: '2' }));
    expect(within(table).getAllByRole('row')[1]?.textContent).toContain('Name 2');
  });

  it('shows the skeleton while the rows load and the empty text after', async () => {
    mountRows(undefined, true);
    const table = await screen.findByRole('table', { name: 'Rows' });
    expect(table.getAttribute('data-state')).toBe('loading');
    cleanup();
    mountRows([], true);
    expect(await screen.findByText('Nobody here.')).toBeTruthy();
  });
});

describe('EndpointGrid read', () => {
  const routes: Route = (c) => (c.path === '/keys' ? { body: { rows: [{ id: 'k1', name: `Key of ${c.search.get('owner')}`, email: '' }], total: 1 } } : undefined);

  const history = createMemoryHistory('/');

  function grid(client: ReturnType<typeof fakeApi>['client'], path: string, owner: string) {
    return (
      <WithConsole me={meOf(['console.enter'])} client={client} history={history}>
        <EndpointGrid<Row> id="keys" label="Keys" module="apikeys" path={path} query={{ owner }} rowKey={(r) => r.id} columns={[{ key: 'name', label: 'Name' }]} />
      </WithConsole>
    );
  }

  it('reads again when only the fixed query changes', async () => {
    const { client } = fakeApi([routes, preferenceRoutes]);
    const view = render(grid(client, '/keys', 'ann'));
    await screen.findByText('Key of ann');
    view.rerender(grid(client, '/keys', 'bob'));
    expect(await screen.findByText('Key of bob')).toBeTruthy();
  });

  it('drops the pending notice of a missing endpoint when the path changes', async () => {
    const { client } = fakeApi([routes, preferenceRoutes]);
    const view = render(grid(client, '/absent', 'ann'));
    await screen.findByText(/\/v1\/console\/absent/);
    view.rerender(grid(client, '/keys', 'ann'));
    expect(await screen.findByText('Key of ann')).toBeTruthy();
  });
});

describe('EndpointGrid empty state', () => {
  function mountEmpty(path: string) {
    const rows: Route = (c) => (c.path === '/keys' ? { body: { rows: [], total: 0 } } : undefined);
    render(
      <WithConsole me={meOf(['console.enter'])} client={fakeApi([rows, preferenceRoutes]).client} history={createMemoryHistory(path)}>
        <EndpointGrid<Row>
          id="keys"
          label="Keys"
          module="apikeys"
          path="/keys"
          rowKey={(r) => r.id}
          filters={[{ key: 'state', label: 'State', type: 'select', options: [{ value: '', label: 'Any' }, { value: 'open', label: 'Open' }] }]}
          emptyText="No key yet."
          emptyIcon="key"
          emptyAction={<button type="button">Create key</button>}
          columns={[{ key: 'name', label: 'Name' }]}
        />
      </WithConsole>,
    );
  }

  it('shows the icon, the text and the next step of an empty endpoint', async () => {
    mountEmpty('/keys');
    const empty = (await screen.findByText('No key yet.')).closest('.lw-empty-state');
    expect(empty?.querySelector('.lw-empty-state__icon svg')).not.toBeNull();
    expect(within(empty as HTMLElement).getByRole('button', { name: 'Create key' })).toBeTruthy();
  });

  it('offers to clear the filters in place of the next step when a filter is on', async () => {
    mountEmpty('/keys?state=open');
    const empty = (await screen.findByRole('button', { name: 'Clear filters' })).closest('.lw-empty-state');
    expect(within(empty as HTMLElement).queryByRole('button', { name: 'Create key' })).toBeNull();
    expect(empty?.querySelector('.lw-empty-state__icon svg')).not.toBeNull();
  });
});

describe('DataGrid header and chips filter', () => {
  interface Job {
    id: string;
    state: string;
  }
  const JOBS: Job[] = [
    { id: 'j1', state: 'queued' },
    { id: 'j2', state: 'failed' },
    { id: 'j3', state: 'queued' },
  ];

  function mountJobs(path: string) {
    const history = createMemoryHistory(path);
    render(
      <WithConsole me={meOf(['console.enter'])} client={fakeApi([preferenceRoutes]).client} history={history}>
        <DataGrid<Job>
          id="jobs"
          label="Jobs"
          rows={JOBS}
          rowKey={(r) => r.id}
          filters={[{ key: 'state', label: 'State', type: 'chips', options: [{ value: '', label: 'All' }, { value: 'queued', label: 'Queued' }, { value: 'failed', label: 'Failed' }] }]}
          columns={[
            { key: 'id', label: 'Job', sortable: true },
            { key: 'state', label: 'State' },
          ]}
        />
      </WithConsole>,
    );
    return { history };
  }

  it('draws a sort icon on each sortable header that follows the sort', async () => {
    mountJobs('/jobs?sort=-id');
    const header = await screen.findByRole('columnheader', { name: /^Job/ });
    expect(header.querySelector('.lw-console-sort-icon svg')?.getAttribute('data-icon')).toBe('arrow-down');
    expect(screen.getByRole('columnheader', { name: 'State' }).querySelector('.lw-console-sort-icon')).toBeNull();
    expect(header.querySelector('.lw-console-resize')).not.toBeNull();
  });

  it('filters the rows with the chips of a chips filter and writes the URL', async () => {
    const { history } = mountJobs('/jobs');
    const table = await screen.findByRole('table', { name: 'Jobs' });
    fireEvent.click(within(screen.getByRole('group', { name: 'State' })).getByRole('button', { name: 'Queued' }));
    await waitFor(() => expect(search(history)).toEqual({ state: 'queued' }));
    expect(within(table).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['j1queued', 'j3queued']);
  });
});

describe('DataGrid date cells', () => {
  interface Stamp {
    id: string;
    day: string;
    time: string;
    utc: string;
  }
  // 20:00 UTC is the next day in Pacific/Kiritimati (UTC+14).
  const AT = '2026-12-01T20:00:00Z';
  const ZONE = 'Pacific/Kiritimati';

  it('formats date and datetime cells in the zone of useTimeZone unless the column sets one', async () => {
    render(
      <FactsProvider facts={{ now: Date.parse(AT), timeZone: ZONE, viewport: 'desktop' }} live={false}>
        <WithConsole me={meOf(['console.enter'])} client={fakeApi([preferenceRoutes]).client} history={createMemoryHistory('/stamps')}>
          <DataGrid<Stamp>
            id="stamps"
            label="Stamps"
            rows={[{ id: 's1', day: AT, time: AT, utc: AT }]}
            rowKey={(r) => r.id}
            columns={[
              { key: 'day', label: 'Day', kind: 'date' },
              { key: 'time', label: 'Time', kind: 'datetime' },
              { key: 'utc', label: 'UTC day', kind: 'date', cell: { timeZone: 'UTC' } },
            ]}
          />
        </WithConsole>
      </FactsProvider>,
    );
    const table = await screen.findByRole('table', { name: 'Stamps' });
    const cells = within(table).getAllByRole('cell').map((c) => c.querySelector('time')?.textContent);
    expect(cells).toEqual([formatCell('date', AT, { timeZone: ZONE }), formatCell('datetime', AT, { timeZone: ZONE }), formatCell('date', AT, { timeZone: 'UTC' })]);
    expect(cells[0]).not.toBe(cells[2]);
  });
});

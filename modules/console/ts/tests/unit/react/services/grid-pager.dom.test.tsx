// The footer of the DataGrid: the rows-per-page choice is saved per operator and grid, and the
// next mount reads its first page with it.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, DataGrid, type GridPage, type GridQuery, PAGE_SIZES, pageSizeKey } from '../../../../src/react/index.mts';
import { fakeApi, meOf, type Route, WithConsole } from '../../../support/dom.tsx';

afterEach(() => {
  cleanup();
});

interface Row {
  id: string;
}

const ROWS: Row[] = Array.from({ length: 120 }, (_, i) => ({ id: `r${i}` }));

/** A preference store that keeps each `PUT` for the next `GET`, as the server does. */
function preferenceStore(): Route {
  const saved = new Map<string, unknown>();
  return (c) => {
    if (!c.path.startsWith('/preferences/')) return undefined;
    const name = decodeURIComponent(c.path.slice('/preferences/'.length));
    if (c.method === 'PUT') saved.set(name, (c.body as { value: unknown }).value);
    return { body: { key: name, value: saved.get(name) ?? null } };
  };
}

function mount(store: Route) {
  const queries: GridQuery[] = [];
  const source = async (q: GridQuery): Promise<GridPage<Row>> => {
    queries.push(q);
    return { rows: ROWS.slice(0, q.pageSize), total: ROWS.length };
  };
  const api = fakeApi([store]);
  const history = createMemoryHistory('/rows');
  render(
    <WithConsole me={meOf(['console.enter'])} client={api.client} history={history}>
      <DataGrid<Row> id="rows" label="Rows" source={source} rowKey={(r) => r.id} columns={[{ key: 'id', label: 'Id' }]} />
    </WithConsole>,
  );
  return { queries, api, history };
}

describe('GridPager', () => {
  it('offers the default page sizes in the footer', async () => {
    mount(preferenceStore());
    const select = (await screen.findByLabelText('Rows per page')) as HTMLSelectElement;
    expect([...select.options].map((o) => Number(o.value))).toEqual(PAGE_SIZES);
    expect(select.value).toBe('25');
  });

  it('keeps the rows-per-page choice of the grid for the next mount', async () => {
    const store = preferenceStore();
    const first = mount(store);
    fireEvent.change(await screen.findByLabelText('Rows per page'), { target: { value: '50' } });
    await waitFor(() => expect(first.queries.at(-1)?.pageSize).toBe(50));
    await waitFor(() => expect(first.api.calls.some((c) => c.method === 'PUT' && c.path === `/preferences/${pageSizeKey('rows')}`)).toBe(true));
    cleanup();
    const second = mount(store);
    await waitFor(() => expect(second.queries.length).toBeGreaterThan(0));
    // The first read waits for the saved size, so no read goes out with the default.
    expect(second.queries.map((q) => q.pageSize)).toEqual([50]);
    expect(second.history.location().search).toBe('');
  });
});

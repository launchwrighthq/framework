// The toolbar of the DataGrid: the search box writes `q` once typing stops and goes to page 1;
// below 1024 px the search box and the filters fold into a "Filters" popover.
import { fakeTimers } from '@launchwrighthq/testing';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, DataGrid, type GridPage, type GridQuery, SEARCH_DEBOUNCE_MS } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

const restores: Array<() => void> = [];
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  for (const restore of restores.splice(0)) restore();
});

interface Row {
  id: string;
  name: string;
}

const ROWS: Row[] = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: `Name ${i}` }));

function mount(path: string) {
  const queries: GridQuery[] = [];
  const source = async (q: GridQuery): Promise<GridPage<Row>> => {
    queries.push(q);
    return { rows: ROWS.slice(0, q.pageSize), total: ROWS.length };
  };
  const history = createMemoryHistory(path);
  render(
    <WithConsole me={meOf(['console.enter'])} client={fakeApi([preferenceRoutes]).client} history={history}>
      <DataGrid<Row>
        id="people"
        label="People"
        source={source}
        rowKey={(r) => r.id}
        search="people"
        filters={[{ key: 'state', label: 'State', type: 'select', options: [{ value: '', label: 'Any' }, { value: 'open', label: 'Open' }] }]}
        columns={[{ key: 'name', label: 'Name' }]}
      />
    </WithConsole>,
  );
  return { queries, history };
}

/** A window narrower than 1024 px for `matchMedia`. */
function narrowWindow(): void {
  const query = { matches: true, addEventListener: () => undefined, removeEventListener: () => undefined };
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => query });
  restores.push(() => Reflect.deleteProperty(window, 'matchMedia'));
}

describe('GridToolbar', () => {
  it('names the 256 px search box after the noun of the grid', async () => {
    mount('/people');
    const box = (await screen.findByLabelText('Search people')) as HTMLInputElement;
    expect(box.placeholder).toBe('Search people');
    expect(box.closest('.lw-console-grid-search')).not.toBeNull();
  });

  it('sends one request with the whole term and page 1 after typing stops', async () => {
    const { queries, history } = mount('/people?page=2');
    await screen.findByText('Name 0');
    await waitFor(() => expect(queries.at(-1)?.page).toBe(2));
    const before = queries.length;
    fakeTimers();
    const box = screen.getByLabelText('Search people');
    // Five key presses in 200 ms: each one restarts the wait.
    for (const text of ['h', 'he', 'hel', 'hell', 'hello']) {
      fireEvent.change(box, { target: { value: text } });
      await act(async () => {
        vi.advanceTimersByTime(40);
      });
    }
    await act(async () => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 41);
    });
    expect(new URLSearchParams(history.location().search).get('q')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    vi.useRealTimers();
    expect(Object.fromEntries(new URLSearchParams(history.location().search))).toEqual({ q: 'hello' });
    await waitFor(() => expect(queries.length).toBe(before + 1));
    expect(queries.at(-1)).toMatchObject({ page: 1, filters: { q: 'hello' } });
  });

  it('folds the search and the filters into a popover with a dot when one is set', async () => {
    narrowWindow();
    mount('/people?state=open');
    const trigger = await screen.findByRole('button', { name: /^Filters/ });
    expect(trigger.querySelector('.lw-console-filter-dot')?.getAttribute('aria-label')).toBe('some filters are set');
    expect(screen.queryByLabelText('Search people')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByLabelText('Search people')).toBeTruthy();
    expect((screen.getByLabelText('State') as HTMLSelectElement).value).toBe('open');
  });
});

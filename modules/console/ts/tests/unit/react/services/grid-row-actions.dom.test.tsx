// The row menu of the DataGrid: a 48 px end column, a header for screen readers, the kit Menu and
// the confirm step of a danger item.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTIONS_WIDTH, createMemoryHistory, DataGrid, type RowAction } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => {
  cleanup();
});

interface Row {
  id: string;
  name: string;
}

const ROWS: Row[] = [
  { id: 'r1', name: 'First' },
  { id: 'r2', name: 'Second' },
];

function mount(actions: (row: Row) => RowAction[]): { opened: string[] } {
  const opened: string[] = [];
  render(
    <WithConsole me={meOf(['console.enter'])} client={fakeApi([preferenceRoutes]).client} history={createMemoryHistory('/rows')}>
      <DataGrid<Row> id="rows" label="Rows" plain rows={ROWS} rowKey={(r) => r.id} onRowClick={(r) => opened.push(r.id)} rowActions={actions} columns={[{ key: 'name', label: 'Name' }]} />
    </WithConsole>,
  );
  return { opened };
}

describe('RowActionsCell', () => {
  it('adds a 48 px end column whose header names it for screen readers only', async () => {
    mount(() => [{ id: 'open', label: 'Open', run: () => undefined }]);
    const table = await screen.findByRole('table', { name: 'Rows' });
    const header = within(table).getAllByRole('columnheader').at(-1);
    expect(header?.textContent).toBe('Actions');
    expect(header?.querySelector('.lw-console-sr-only')?.textContent).toBe('Actions');
    expect(table.querySelector('col.lw-console-row-actions')?.getAttribute('style')).toBe(`width: ${ACTIONS_WIDTH}px;`);
  });

  it('opens the kit menu from the kebab button without opening the row', async () => {
    const runs: string[] = [];
    const { opened } = mount((row) => [{ id: 'open', label: 'Open', run: () => void runs.push(row.id) }]);
    const row = (await screen.findByText('Second')).closest('tr') as HTMLElement;
    const kebab = within(row).getByRole('button', { name: 'Row actions' });
    fireEvent.click(kebab);
    expect(kebab.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(within(row).getByRole('menuitem', { name: 'Open' }));
    await waitFor(() => expect(runs).toEqual(['r2']));
    expect(opened).toEqual([]);
  });

  it('runs a danger item only after the confirm dialog', async () => {
    const runs: string[] = [];
    mount((row) => [{ id: 'archive', label: 'Archive', danger: true, confirm: { title: `Archive ${row.name}?`, danger: true }, run: () => void runs.push(row.id) }]);
    const row = (await screen.findByText('First')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    const item = within(row).getByRole('menuitem', { name: 'Archive' });
    expect(item.querySelector('.lw-console-menu-danger')).not.toBeNull();
    fireEvent.click(item);
    await screen.findByRole('alertdialog', { name: 'Archive First?' });
    expect(runs).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(runs).toEqual(['r1']));
  });

  it('leaves the cell empty for a row with no action', async () => {
    mount((row) => (row.id === 'r1' ? [] : [{ id: 'open', label: 'Open', run: () => undefined }]));
    const first = (await screen.findByText('First')).closest('tr') as HTMLElement;
    expect(within(first).queryByRole('button', { name: 'Row actions' })).toBeNull();
  });
});

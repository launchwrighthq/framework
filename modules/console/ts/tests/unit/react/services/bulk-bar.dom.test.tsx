// Row selection and bulk actions of the DataGrid: the check boxes, the bulk bar, the confirm step,
// the leaf of an action and the reset of the selection when the filters change.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, DataGrid, type GridPage, type GridQuery } from '../../../../src/react/index.mts';
import type { BulkAction } from '../../../../src/react/services/bulk-bar.tsx';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

interface Row {
  id: string;
  name: string;
}

const ROWS: Row[] = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, name: `Name ${i}` }));

function mount(actions: BulkAction<Row>[], permissions: string[] = ['console.enter']) {
  const reads: GridQuery[] = [];
  const source = async (q: GridQuery): Promise<GridPage<Row>> => {
    reads.push(q);
    const start = (q.page - 1) * q.pageSize;
    return { rows: ROWS.slice(start, start + q.pageSize), total: ROWS.length };
  };
  const api = fakeApi([preferenceRoutes]);
  const opened: string[] = [];
  render(
    <WithConsole me={meOf(permissions)} client={api.client} history={createMemoryHistory('/people')}>
      <DataGrid<Row>
        id="people"
        label="People"
        source={source}
        rowKey={(r) => r.id}
        pageSizes={[3]}
        filters={[{ key: 'q', label: 'Search', type: 'text' }]}
        columns={[{ key: 'name', label: 'Name' }]}
        onRowClick={(r) => opened.push(r.id)}
        bulkActions={actions}
      />
    </WithConsole>,
  );
  return { reads, opened };
}

function recordingAction(into: string[][], extra: Partial<BulkAction<Row>> = {}): BulkAction<Row> {
  return {
    id: 'archive',
    label: 'Archive',
    run: (rows) => {
      into.push(rows.map((r) => r.id));
    },
    ...extra,
  };
}

const rowBox = (id: string): HTMLInputElement => screen.getByRole('checkbox', { name: `Select row ${id}` });

describe('BulkBar', () => {
  it('selects rows across pages and runs the action once with every selected row', async () => {
    const runs: string[][] = [];
    const { reads } = mount([recordingAction(runs)]);
    await screen.findByText('Name 0');
    fireEvent.click(rowBox('r1'));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('Name 3');
    fireEvent.click(rowBox('r4'));
    expect(screen.getByRole('status').textContent).toBe('2 selected');
    const before = reads.length;
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(runs).toEqual([['r1', 'r4']]));
    await waitFor(() => expect(reads.length).toBe(before + 1));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('selects every row of the page from the header and marks a part selection as mixed', async () => {
    mount([recordingAction([])]);
    await screen.findByText('Name 0');
    const page = screen.getByRole('checkbox', { name: 'Select the rows of this page' }) as HTMLInputElement;
    fireEvent.click(rowBox('r0'));
    expect(page.indeterminate).toBe(true);
    fireEvent.click(page);
    expect(['r0', 'r1', 'r2'].map((id) => rowBox(id).checked)).toEqual([true, true, true]);
    expect(page.indeterminate).toBe(false);
    fireEvent.click(page);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps a click on a row check box from opening the row', async () => {
    const { opened } = mount([recordingAction([])]);
    await screen.findByText('Name 0');
    fireEvent.click(rowBox('r2'));
    expect(opened).toEqual([]);
    fireEvent.click(screen.getByText('Name 2'));
    expect(opened).toEqual(['r2']);
  });

  it('runs nothing when the operator cancels the confirm dialog', async () => {
    const runs: string[][] = [];
    mount([recordingAction(runs, { danger: true, confirm: (rows) => ({ title: `Archive ${rows.length} rows?` }) })]);
    await screen.findByText('Name 0');
    fireEvent.click(rowBox('r0'));
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Archive 1 rows?' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    expect(runs).toEqual([]);
    expect(screen.getByRole('status').textContent).toBe('1 selected');
  });

  it('keeps the selection and shows the error when the action fails', async () => {
    mount([recordingAction([], { run: () => Promise.reject(new Error('archive refused')) })]);
    await screen.findByText('Name 0');
    fireEvent.click(rowBox('r0'));
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('The change failed: archive refused')).toBeTruthy();
    expect(rowBox('r0').checked).toBe(true);
  });

  it('leaves out an action whose leaf the operator lacks, and the check boxes with it', async () => {
    mount([recordingAction([], { permission: 'people.archive' })]);
    await screen.findByText('Name 0');
    expect(screen.queryByRole('checkbox', { name: 'Select row r0' })).toBeNull();
  });

  it('clears the selection when a filter changes', async () => {
    mount([recordingAction([])]);
    await screen.findByText('Name 0');
    fireEvent.click(rowBox('r0'));
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'na' } });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});

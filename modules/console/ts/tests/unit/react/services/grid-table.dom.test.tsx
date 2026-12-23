// The table of the DataGrid: the totals, the open row, the column hint, the double click, the
// compact rows, and the height that a refetch and `fill` give the grid.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, DataGrid, type DataGridProps, type GridPage } from '../../../../src/react/index.mts';
import { FILL_GAP } from '../../../../src/react/services/grid-height.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

const restores: Array<() => void> = [];
afterEach(() => {
  cleanup();
  for (const restore of restores.splice(0)) restore();
});

interface Row {
  id: string;
  name: string;
  orders: number;
  spent: number;
}

const ROWS: Row[] = [
  { id: 'r1', name: 'Ann', orders: 3, spent: 10 },
  { id: 'r2', name: 'Bob', orders: 4, spent: 20 },
];

/** The props of a test: the shared ones filled in. */
type Extra = Partial<DataGridProps<Row>>;

function mount(extra: Extra = {}) {
  const props = {
    id: 'people',
    label: 'People',
    rowKey: (r: Row) => r.id,
    rows: ROWS,
    columns: [
      { key: 'name', label: 'Name', sortable: true },
      { key: 'orders', label: 'Orders', kind: 'number', hint: 'Paid orders only.' },
      { key: 'spent', label: 'Spent', kind: 'money', cell: { currency: 'EUR', locale: 'en-US' } },
    ],
    ...extra,
  } as DataGridProps<Row>;
  render(
    <WithConsole me={meOf(['console.enter'])} client={fakeApi([preferenceRoutes]).client} history={createMemoryHistory('/people')}>
      <DataGrid<Row> {...props} />
    </WithConsole>,
  );
  return screen.getByRole('table', { name: 'People' });
}

describe('GridTable', () => {
  it('pins the totals under the header, in the look of each column', () => {
    const table = mount({ totalRow: { label: 'Total of 2 people', values: { orders: 7, spent: 30 } } });
    const row = table.querySelector('thead .lw-console-total');
    expect([...(row?.children ?? [])].map((c) => c.textContent)).toEqual(['Total of 2 people', '7', '€30.00']);
    expect(table.querySelector('tfoot')).toBeNull();
  });

  it('puts the totals in the foot, and the label spans the columns before the first total', () => {
    const table = mount({
      rowActions: () => [{ id: 'open', label: 'Open', run: () => undefined }],
      totalRow: { label: 'Total', values: { spent: 30 }, at: 'foot' },
    });
    const cells = [...(table.querySelector('tfoot .lw-console-total')?.children ?? [])] as HTMLTableCellElement[];
    expect(cells.map((c) => [c.textContent, c.colSpan])).toEqual([['Total', 2], ['€30.00', 1], ['', 1]]);
  });

  it('marks the open row', () => {
    const table = mount({ selectedRowId: 'r2' });
    const open = within(table).getAllByRole('row').filter((r) => r.getAttribute('aria-current') === 'true');
    expect(open.map((r) => r.dataset.open)).toEqual(['true']);
    expect(open[0]?.textContent).toContain('Bob');
  });

  it('explains a column in a tooltip on its header', () => {
    mount();
    const header = screen.getByRole('columnheader', { name: /^Orders/ });
    const hint = within(header).getByRole('button', { name: 'About Orders' });
    fireEvent.focus(hint);
    expect(document.body.textContent).toContain('Paid orders only.');
  });

  it('runs the double click of a row', () => {
    const opened: string[] = [];
    mount({ onRowDoubleClick: (r) => opened.push(r.id) });
    fireEvent.doubleClick(screen.getByText('Ann'));
    expect(opened).toEqual(['r1']);
  });

  it('marks a compact grid for the stylesheet', () => {
    const table = mount({ density: 'compact' });
    expect(table.closest('.lw-console-grid')?.getAttribute('data-density')).toBe('compact');
  });

  it('fills the window under its top edge, and follows a resize', () => {
    const table = mount({ fill: true });
    const grid = table.closest<HTMLElement>('.lw-console-grid');
    expect(grid?.style.height).toBe(`${window.innerHeight - FILL_GAP}px`);
    const before = window.innerHeight;
    restores.push(() => Object.defineProperty(window, 'innerHeight', { configurable: true, value: before }));
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(grid?.style.height).toBe(`${1000 - FILL_GAP}px`);
  });

  it('holds the height of the last rows while it reads again', async () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 480 });
    restores.push(() => Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight'));
    let answer: (page: GridPage<Row>) => void = () => undefined;
    let calls = 0;
    const source = (): Promise<GridPage<Row>> => {
      calls += 1;
      return calls === 1 ? Promise.resolve({ rows: ROWS, total: 2 }) : new Promise((resolve) => (answer = resolve));
    };
    const table = mount({ rows: undefined, source } as Extra);
    await screen.findByText('Ann');
    const body = table.closest<HTMLElement>('.lw-console-grid-body');
    expect(body?.style.minHeight).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    await waitFor(() => expect(body?.style.minHeight).toBe('480px'));
    await act(async () => answer({ rows: [], total: 0 }));
    expect(body?.style.minHeight).toBe('');
  });
});

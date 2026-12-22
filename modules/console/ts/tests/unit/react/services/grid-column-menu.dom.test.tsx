// The column menu of the DataGrid: the places, the moves by key and by drag, the last visible
// column and the restore of the defaults.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, DataGrid } from '../../../../src/react/index.mts';
import { DEFAULT_LAYOUT } from '../../../../src/react/services/grid-state.mts';
import { fakeApi, meOf, preferenceStore, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

interface Row {
  id: string;
}

const LABELS = ['Name', 'Email', 'Plan', 'Orders'];

async function mount(saved: unknown = null) {
  const api = fakeApi([preferenceStore(new Map([['grid.people', saved]]))]);
  render(
    <WithConsole me={meOf(['console.enter'])} client={api.client} history={createMemoryHistory('/people')}>
      <DataGrid<Row> id="people" label="People" rows={[{ id: 'r1' }]} rowKey={(r) => r.id} columns={LABELS.map((label) => ({ key: label.toLowerCase(), label }))} />
    </WithConsole>,
  );
  await waitFor(() => expect(api.calls.some((c) => c.method === 'GET' && c.path === '/preferences/grid.people')).toBe(true));
  fireEvent.click(await screen.findByRole('button', { name: 'Columns' }));
  const puts = (): unknown[] => api.calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/grid.people').map((c) => c.body);
  return { puts, list: screen.getByRole('list', { name: 'Columns' }) };
}

/** jsdom lays out nothing: the rows get their height, and the list a box that the pointer stays inside. */
function layOut(list: HTMLElement): void {
  for (const row of list.querySelectorAll('li')) Object.defineProperty(row, 'offsetHeight', { value: 32 });
  list.getBoundingClientRect = () => ({ top: 0, bottom: 400 }) as DOMRect;
}

const headers = (): (string | null)[] => screen.getAllByRole('columnheader').map((h) => h.textContent);
const grip = (label: string): HTMLElement => screen.getByRole('button', { name: new RegExp(`^Move ${label}, place`) });

describe('ColumnMenu', () => {
  it('numbers the places, and the arrow keys, Home and End move a column', async () => {
    const { list, puts } = await mount();
    expect([...list.querySelectorAll('.lw-console-grid-place')].map((e) => e.textContent)).toEqual(['1', '2', '3', '4']);
    fireEvent.keyDown(grip('Email'), { key: 'ArrowDown' });
    await waitFor(() => expect(headers()).toEqual(['Name', 'Plan', 'Email', 'Orders']));
    expect(grip('Email').getAttribute('aria-label')).toBe('Move Email, place 3');
    expect(within(list.parentElement as HTMLElement).getByRole('status').textContent).toBe('Email is at place 3 of 4.');
    fireEvent.keyDown(grip('Email'), { key: 'Home' });
    await waitFor(() => expect(headers()).toEqual(['Email', 'Name', 'Plan', 'Orders']));
    const before = puts().length;
    fireEvent.keyDown(grip('Email'), { key: 'ArrowUp' });
    expect(puts()).toHaveLength(before);
    fireEvent.keyDown(grip('Email'), { key: 'End' });
    await waitFor(() => expect(headers()).toEqual(['Name', 'Plan', 'Orders', 'Email']));
  });

  it('moves a column by a drag of its grip and saves once on release', async () => {
    const { list, puts } = await mount();
    layOut(list);
    fireEvent.pointerDown(grip('Name'), { button: 0, clientY: 100 });
    fireEvent.pointerMove(document, { clientY: 170 });
    expect(list.querySelector('[data-held="true"]')?.getAttribute('data-column')).toBe('name');
    expect(puts()).toEqual([]);
    fireEvent.pointerUp(document, { clientY: 170 });
    await waitFor(() => expect(headers()).toEqual(['Email', 'Plan', 'Name', 'Orders']));
    expect(puts()).toHaveLength(1);
  });

  it('puts the held column back on Escape and keeps the menu open', async () => {
    const { list, puts } = await mount();
    layOut(list);
    fireEvent.pointerDown(grip('Name'), { button: 0, clientY: 100 });
    fireEvent.pointerMove(document, { clientY: 170 });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.pointerUp(document, { clientY: 170 });
    expect(headers()).toEqual(LABELS);
    expect(puts()).toEqual([]);
    expect(screen.getByRole('list', { name: 'Columns' })).toBeTruthy();
  });

  it('locks the last visible column', async () => {
    await mount({ order: ['name', 'email', 'plan', 'orders'], hidden: ['plan', 'orders'] });
    await waitFor(() => expect(headers()).toEqual(['Name', 'Email']));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Email' }));
    await waitFor(() => expect(headers()).toEqual(['Name']));
    const last = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Name' });
    expect(last.disabled).toBe(true);
    expect(screen.getByText('The last visible column cannot be hidden.')).toBeTruthy();
  });

  it('restores the order, the visibility and the widths with one press', async () => {
    const { puts } = await mount({ order: ['orders', 'name', 'email', 'plan'], hidden: ['plan'], widths: { name: 300 } });
    await waitFor(() => expect(headers()).toEqual(['Orders', 'Name', 'Email']));
    const restore = screen.getByRole<HTMLButtonElement>('button', { name: 'Restore the default columns' });
    fireEvent.click(restore);
    await waitFor(() => expect(headers()).toEqual(LABELS));
    expect(puts()).toEqual([{ value: DEFAULT_LAYOUT }]);
    expect(document.querySelector('col[data-key="name"]')?.getAttribute('style')).not.toContain('300px');
    await waitFor(() => expect(restore.disabled).toBe(true));
  });
});

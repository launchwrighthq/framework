// The filters of the DataGrid: each type writes its URL keys, the chips remove them, and the apply
// mode reads the source once per "Apply".
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FactsProvider } from '@launchwrighthq/ui/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, DataGrid, type DataGridCommonProps, type GridFilter, type GridPage, type GridQuery } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

interface Row {
  id: string;
}

const NOW = Date.parse('2026-12-15T10:00:00Z');
const FILTERS: GridFilter[] = [
  { key: 'status', label: 'Status', type: 'multi', options: [{ value: 'active', label: 'Active', count: 1204 }, { value: 'blocked', label: 'Blocked' }] },
  { key: 'joined', label: 'Joined', type: 'date-range' },
  { key: 'orders', label: 'Orders', type: 'number-range', min: 0, hint: 'Whole numbers from 0.' },
  { key: 'staff', label: 'Staff', type: 'boolean' },
  { key: 'plan', label: 'Plan', type: 'select', options: [{ value: 'pro', label: 'Pro' }] },
];

function mount(path: string, extra: Partial<DataGridCommonProps<Row>> = {}) {
  const queries: GridQuery[] = [];
  const source = async (q: GridQuery): Promise<GridPage<Row>> => {
    queries.push(q);
    return { rows: [{ id: 'r1' }], total: 1 };
  };
  const history = createMemoryHistory(path);
  render(
    <FactsProvider facts={{ now: NOW, timeZone: 'UTC', viewport: 'desktop' }} live={false}>
      <WithConsole me={meOf(['console.enter'])} client={fakeApi([preferenceRoutes]).client} history={history}>
        <DataGrid<Row> id="people" label="People" source={source} rowKey={(r) => r.id} filters={FILTERS} columns={[{ key: 'id', label: 'Id' }]} {...extra} />
      </WithConsole>
    </FactsProvider>,
  );
  return { queries, params: () => Object.fromEntries(new URLSearchParams(history.location().search)) };
}

const chips = (): (string | null)[] => [...document.querySelectorAll('.lw-console-active-text')].map((e) => e.textContent);
const trigger = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name });

describe('grid filters', () => {
  it('writes the values of a multi filter in the order of its choices, and clears them', async () => {
    const { params, queries } = mount('/people');
    await screen.findByText('r1');
    fireEvent.click(trigger('Status'));
    const panel = screen.getByRole('dialog', { name: 'Status' });
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Blocked' }));
    await waitFor(() => expect(params()).toEqual({ status: 'blocked' }));
    fireEvent.click(within(panel).getByRole('checkbox', { name: /^Active/ }));
    await waitFor(() => expect(params()).toEqual({ status: 'active,blocked' }));
    await waitFor(() => expect(queries.at(-1)?.filters).toEqual({ status: 'active,blocked' }));
    expect(panel.textContent).toContain('2 selected');
    expect(chips()).toEqual(['Status: Active', 'Status: Blocked']);
    fireEvent.click(within(panel).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(params()).toEqual({}));
    expect(chips()).toEqual([]);
  });

  it('writes a number range on Enter and shows an error for ends in the wrong order', async () => {
    const { params } = mount('/people');
    await screen.findByText('r1');
    fireEvent.click(trigger('Orders'));
    const panel = screen.getByRole('dialog', { name: 'Orders' });
    expect(panel.textContent).toContain('Whole numbers from 0.');
    const [from, to] = [within(panel).getByLabelText('From'), within(panel).getByLabelText('To')];
    fireEvent.change(from, { target: { value: '30' } });
    fireEvent.change(to, { target: { value: '20' } });
    fireEvent.keyDown(to, { key: 'Enter' });
    expect(within(panel).getByRole('alert').textContent).toBe('The first number is above the last one.');
    expect(params()).toEqual({});
    fireEvent.change(from, { target: { value: '1' } });
    fireEvent.keyDown(from, { key: 'Enter' });
    await waitFor(() => expect(params()).toEqual({ ordersFrom: '1', ordersTo: '20' }));
    expect(screen.queryByRole('dialog', { name: 'Orders' })).toBeNull();
    expect(chips()).toEqual(['Orders: 1 to 20']);
  });

  it('writes a number range on a press outside and drops the typed text on Escape', async () => {
    const { params } = mount('/people');
    await screen.findByText('r1');
    fireEvent.click(trigger('Orders'));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '5' } });
    fireEvent.keyDown(screen.getByLabelText('From'), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Orders' })).toBeNull();
    expect(params()).toEqual({});
    fireEvent.click(trigger('Orders'));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '5' } });
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(params()).toEqual({ ordersFrom: '5' }));
  });

  it('writes yes and no of a boolean filter, and "Any" clears it', async () => {
    const { params } = mount('/people');
    await screen.findByText('r1');
    fireEvent.click(trigger('Staff'));
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    await waitFor(() => expect(params()).toEqual({ staff: 'false' }));
    expect(chips()).toEqual(['Staff: No']);
    fireEvent.click(screen.getByRole('radio', { name: 'Any' }));
    await waitFor(() => expect(params()).toEqual({}));
  });

  it('names a date range by its preset, and by its days without one', async () => {
    mount('/people?joinedFrom=2026-12-01T00:00:00.000Z&joinedTo=2026-12-05T00:00:00.000Z');
    await screen.findByText('r1');
    expect(chips()).toEqual(['Joined: Dec 1 to Dec 4, 2026']);
    cleanup();
    const { queries } = mount('/people?joinedFrom=2026-12-09T00:00:00.000Z&joinedTo=2026-12-16T00:00:00.000Z');
    await screen.findByText('r1');
    expect(chips()).toEqual(['Joined: Last 7 days']);
    expect(queries[0]?.filters).toEqual({ joinedFrom: '2026-12-09T00:00:00.000Z', joinedTo: '2026-12-16T00:00:00.000Z' });
  });

  it('adds "Any" to a select with no empty choice', async () => {
    const { params } = mount('/people?plan=pro');
    await screen.findByText('r1');
    const plan = screen.getByLabelText<HTMLSelectElement>('Plan');
    expect([...plan.options].map((o) => [o.value, o.textContent])).toEqual([['', 'Any'], ['pro', 'Pro']]);
    fireEvent.change(plan, { target: { value: '' } });
    await waitFor(() => expect(params()).toEqual({}));
  });

  it('removes one chip, moves the focus to the next, and clears the rest but not the search', async () => {
    const { params } = mount('/people?q=ann&status=active,blocked&staff=true', { search: 'people' });
    await screen.findByText('r1');
    fireEvent.click(trigger('Remove the filter Status: Active'));
    await waitFor(() => expect(params()).toEqual({ q: 'ann', status: 'blocked', staff: 'true' }));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove the filter Status: Blocked');
    fireEvent.click(trigger('Clear all'));
    await waitFor(() => expect(params()).toEqual({ q: 'ann' }));
    expect(screen.queryByRole('group', { name: 'Active filters' })).toBeNull();
  });

  it('draws the control of the page after the filters', async () => {
    mount('/people', { filterSlot: <button type="button">Segment</button> });
    await screen.findByText('r1');
    expect(trigger('Segment').closest('.lw-console-grid-toolbar')).not.toBeNull();
  });
});

describe('grid filters in the apply mode', () => {
  it('sends no request for two edits, shows their count, and sends one request on Apply', async () => {
    const { params, queries } = mount('/people', { filterMode: 'apply' });
    await screen.findByText('r1');
    expect((trigger('Apply') as HTMLButtonElement).disabled).toBe(true);
    const before = queries.length;
    fireEvent.click(trigger('Staff'));
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.change(screen.getByLabelText('Plan'), { target: { value: 'pro' } });
    const apply = trigger(/^Apply/);
    expect(apply.querySelector('.lw-console-filter-changed')?.textContent).toBe('2');
    expect(params()).toEqual({});
    expect(chips()).toEqual([]);
    expect(queries).toHaveLength(before);
    fireEvent.click(apply);
    await waitFor(() => expect(params()).toEqual({ staff: 'true', plan: 'pro' }));
    await waitFor(() => expect(queries).toHaveLength(before + 1));
    expect(chips()).toEqual(['Staff: Yes', 'Plan: Pro']);
  });

  it('drops the changes that wait on Reset', async () => {
    const { params } = mount('/people?plan=pro', { filterMode: 'apply' });
    await screen.findByText('r1');
    fireEvent.change(screen.getByLabelText('Plan'), { target: { value: '' } });
    fireEvent.click(trigger('Reset'));
    expect(screen.getByLabelText<HTMLSelectElement>('Plan').value).toBe('pro');
    expect(params()).toEqual({ plan: 'pro' });
  });
});

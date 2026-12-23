// The dashboard board in jsdom: the range and filters of each widget, kept in the layout preference.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, defineWidget, type PageEntry, widgetChoice, type WidgetProps } from '../../../../src/react/index.mts';
import { WidgetBoard } from '../../../../src/react/services/board.tsx';
import { fakeApi, meOf, preferenceRoutes, preferenceStore, type Route, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

function Shows({ range, filters }: WidgetProps): ReactNode {
  return <p data-shows>{`${range ?? 'none'} ${Object.values(filters).join(',')}`}</p>;
}

const JOBS = defineWidget({
  id: 'jobs.finished',
  title: 'Jobs finished',
  ranges: ['today', '7d', '30d'],
  defaultRange: '30d',
  filters: [
    {
      key: 'action',
      label: 'Action',
      options: [
        { value: '', label: 'Any action' },
        { value: 'login', label: 'Login' },
      ],
    },
  ],
  component: Shows,
});
const ACCOUNTS = defineWidget({ id: 'accounts.total', title: 'Accounts', ranges: ['7d', 'all'], defaultRange: 'all', component: Shows });

function mount(route: Route) {
  const api = fakeApi([route]);
  render(
    <WithConsole me={meOf(['console.enter'])} client={api.client} history={createMemoryHistory('/')}>
      <WidgetBoard widgets={[JOBS, ACCOUNTS]} />
    </WithConsole>,
  );
  return api;
}

const shown = (id: string): string | null | undefined => document.querySelector(`[data-widget="${id}"] [data-shows]`)?.textContent;

describe('WidgetBoard', () => {
  it('passes a new range to one widget and keeps the range of the other', async () => {
    mount(preferenceStore());
    await waitFor(() => expect(shown('jobs.finished')).toBe('30d '));
    fireEvent.change(screen.getByRole('combobox', { name: 'Jobs finished: Range' }), { target: { value: '7d' } });
    await waitFor(() => expect(shown('jobs.finished')).toBe('7d '));
    expect(shown('accounts.total')).toBe('all ');
  });

  it('keeps the range and the filter of a widget through a reload', async () => {
    const store = preferenceStore();
    const api = mount(store);
    await waitFor(() => expect(shown('jobs.finished')).toBe('30d '));
    fireEvent.change(screen.getByRole('combobox', { name: 'Jobs finished: Range' }), { target: { value: 'today' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Jobs finished: Action' }), { target: { value: 'login' } });
    await waitFor(() => expect(shown('jobs.finished')).toBe('today login'));
    cleanup();
    const last = api.calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/dashboard.layout').at(-1);
    expect(last?.body).toEqual({ value: { widgets: { 'jobs.finished': { range: 'today', filters: { action: 'login' } } } } });
    mount(store);
    await waitFor(() => expect(shown('jobs.finished')).toBe('today login'));
    expect(shown('accounts.total')).toBe('all ');
  });

  it('draws no menu, grip or corner outside edit mode', async () => {
    mount(preferenceStore());
    await waitFor(() => expect(shown('accounts.total')).toBe('all '));
    expect(screen.getAllByRole('button').map((el) => el.textContent)).toEqual(['Edit layout']);
  });
});

describe('WidgetBoard in the shell', () => {
  const PAGES: PageEntry[] = [{ page: { meta: consolePage({ path: '/board', permission: null, title: 'Board' }), default: () => <WidgetBoard widgets={[JOBS, ACCOUNTS]} /> } }];

  it('draws Edit layout and Done on the page title line', async () => {
    const api = fakeApi([(c) => (c.path === '/me' ? { body: meOf(['console.enter']) } : undefined), preferenceRoutes]);
    render(<ConsoleApp pages={PAGES} client={api.client} history={createMemoryHistory('/board')} staleBundle={false} />);
    const row = (): HTMLElement => document.querySelector('.lw-console-title-row') as HTMLElement;
    await screen.findByRole('heading', { level: 1, name: 'Board' });
    const edit = await within(row()).findByRole('button', { name: 'Edit layout' });
    expect(document.querySelector('.lw-console-board .lw-console-actions')).toBeNull();
    await waitFor(() => expect(edit).toHaveProperty('disabled', false));
    fireEvent.click(edit);
    expect(within(row()).getAllByRole('button').map((el) => el.getAttribute('aria-label') ?? el.textContent)).toEqual(['Add a widget', 'Done']);
    fireEvent.click(within(row()).getByRole('button', { name: 'Done' }));
    expect(within(row()).getByRole('button', { name: 'Edit layout' })).toBeTruthy();
  });
});

describe('widgetChoice', () => {
  it('reads an old layout entry with the widget defaults', () => {
    expect(widgetChoice(JOBS, undefined)).toEqual({ range: '30d', filters: { action: '' } });
  });

  it('drops a saved range or filter value that the widget no longer offers', () => {
    expect(widgetChoice(JOBS, { range: '90d', filters: { action: 'publish' } })).toEqual({ range: '30d', filters: { action: '' } });
  });

  it('gives range null to a widget that offers no range', () => {
    const plain = defineWidget({ id: 'plain', title: 'Plain', component: Shows });
    expect(widgetChoice(plain, { range: '7d' })).toEqual({ range: null, filters: {} });
  });
});

describe('widgetChoice with a custom range', () => {
  const custom = '2026-12-01T00:00:00.000Z/2026-12-08T00:00:00.000Z';

  it('keeps a custom range for a widget with ranges', () => {
    expect(widgetChoice(JOBS, { range: custom }).range).toBe(custom);
  });

  it('gives the default range to a widget that takes no custom one', () => {
    const fixed = defineWidget({ id: 'fixed', title: 'Fixed', ranges: ['7d', '30d'], customRange: false, component: Shows });
    expect(widgetChoice(fixed, { range: custom }).range).toBe('7d');
  });
});

describe('defineWidget', () => {
  it.each([
    [{ span: 5 }, /span/],
    [{ h: 1 }, /h 1 is not/],
    [{ h: 25 }, /h 25 is not/],
  ])('refuses a size outside the board: %j', (size, message) => {
    expect(() => defineWidget({ id: 'x', title: 'X', component: Shows, ...(size as object) })).toThrow(message);
  });

  it('refuses a default range outside the ranges', () => {
    expect(() => defineWidget({ id: 'x', title: 'X', ranges: ['7d'], defaultRange: '30d', component: Shows })).toThrow(/defaultRange "30d" is not in ranges/);
  });

  it('refuses a filter default that is not an option', () => {
    expect(() => defineWidget({ id: 'x', title: 'X', filters: [{ key: 'kind', label: 'Kind', options: [{ value: 'a', label: 'A' }], default: 'b' }], component: Shows })).toThrow(
      /default "b" is not an option/,
    );
  });
});

// The dashboard board in jsdom: the range and filters of each widget, kept in the layout preference.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleApp, consolePage, createMemoryHistory, defineWidget, type PageEntry, WidgetBoard, widgetChoice, type WidgetProps } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, type Route, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

/** A preference store that keeps each saved value, so a second mount reads what the first one saved. */
function keptPreferences(): Route {
  const kept = new Map<string, unknown>();
  return (c) => {
    if (!c.path.startsWith('/preferences/')) return undefined;
    const key = decodeURIComponent(c.path.slice('/preferences/'.length));
    if (c.method === 'PUT') kept.set(key, (c.body as { value: unknown }).value);
    return { body: { key, value: kept.get(key) ?? null } };
  };
}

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
    mount(keptPreferences());
    await waitFor(() => expect(shown('jobs.finished')).toBe('30d '));
    fireEvent.change(screen.getByRole('combobox', { name: 'Jobs finished: Range' }), { target: { value: '7d' } });
    await waitFor(() => expect(shown('jobs.finished')).toBe('7d '));
    expect(shown('accounts.total')).toBe('all ');
  });

  it('keeps the range and the filter of a widget through a reload', async () => {
    const store = keptPreferences();
    const api = mount(store);
    await waitFor(() => expect(shown('jobs.finished')).toBe('30d '));
    fireEvent.change(screen.getByRole('combobox', { name: 'Jobs finished: Range' }), { target: { value: 'today' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Jobs finished: Action' }), { target: { value: 'login' } });
    await waitFor(() => expect(shown('jobs.finished')).toBe('today login'));
    const last = api.calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/dashboard.layout').at(-1);
    expect(last?.body).toEqual({ value: { order: ['jobs.finished', 'accounts.total'], hidden: [], widgets: { 'jobs.finished': { range: 'today', filters: { action: 'login' } } } } });
    cleanup();
    mount(store);
    await waitFor(() => expect(shown('jobs.finished')).toBe('today login'));
    expect(shown('accounts.total')).toBe('all ');
  });

  it('hides a widget from its menu', async () => {
    mount(keptPreferences());
    await waitFor(() => expect(shown('accounts.total')).toBe('all '));
    fireEvent.click(screen.getByRole('button', { name: 'Accounts: menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide' }));
    await waitFor(() => expect(document.querySelector('[data-widget="accounts.total"]')).toBeNull());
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
    fireEvent.click(edit);
    expect(within(row()).getByRole('button', { name: 'Done' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('list', { name: 'Widgets' })).toBeTruthy();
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

describe('defineWidget', () => {
  it('refuses a default range outside the ranges', () => {
    expect(() => defineWidget({ id: 'x', title: 'X', ranges: ['7d'], defaultRange: '30d', component: Shows })).toThrow(/defaultRange "30d" is not in ranges/);
  });

  it('refuses a filter default that is not an option', () => {
    expect(() => defineWidget({ id: 'x', title: 'X', filters: [{ key: 'kind', label: 'Kind', options: [{ value: 'a', label: 'A' }], default: 'b' }], component: Shows })).toThrow(
      /default "b" is not an option/,
    );
  });
});

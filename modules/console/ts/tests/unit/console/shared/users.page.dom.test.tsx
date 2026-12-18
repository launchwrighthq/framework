// The users page `/users`: the person cell, the row menu, the user figures over the grid, and a
// linked filter such as `reach` that reaches the endpoint.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import * as usersPage from '../../../../src/console/shared/users.page.tsx';
import { newUserWeeks } from '../../../../src/console/shared/user-figures.tsx';
import { ConsoleApp, createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const ADA = { id: '0190f0f0-aaaa-7000-8000-00000000beef', email: 'ada@example.com', displayName: 'Ada Marlowe', locale: 'en', status: 'active', createdAt: '2026-11-21T09:00:00.000Z' };
const NO_MAIL = { ...ADA, id: '0190f0f0-bbbb-7000-8000-00000000cafe', email: null, displayName: 'Theo Rossi' };

/** 14 days of one new user per day, then 7 days of three per day. */
const BUCKETS = Array.from({ length: 21 }, (_, i) => ({ at: `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`, values: { search: i < 14 ? 1 : 3 } }));

function mount(path = '/users') {
  const api = fakeApi([
    (c) => (c.path === '/me' ? { body: meOf(['console.enter', 'users.read', 'auth.impersonate', 'auth.revoke', 'console.analytics.read', 'audience.read'], { modules: ['auth', 'analytics', 'audience'] }) } : undefined),
    (c) => (c.path === '/users' && c.method === 'GET' ? { body: { rows: [ADA, NO_MAIL], total: 2 } } : undefined),
    (c) => (c.path === '/online' ? { body: { count: 5, rows: [] } } : undefined),
    (c) => (c.path === '/audience/acquisition' ? { body: { total: 35, rows: [{ key: 'search', value: 35 }], buckets: BUCKETS } } : undefined),
    (c) => (c.method === 'POST' && c.path === `/users/${ADA.id}/sign-out` ? { body: { ended: 2 } } : undefined),
    preferenceRoutes,
  ]);
  render(<ConsoleApp pages={[{ module: 'auth', page: usersPage }]} client={api.client} history={createMemoryHistory(path)} staleBundle={false} />);
  return api;
}

describe('Users page', () => {
  it('shows the name over the email in the person cell', async () => {
    mount();
    const row = (await screen.findByText('Ada Marlowe')).closest('tr') as HTMLElement;
    expect(within(row).getByText('ada@example.com')).toBeTruthy();
    expect(within(row).getByText('active').closest('[data-tone]')?.getAttribute('data-tone')).toBe('success');
  });

  it('shows the name alone for a user without an email', async () => {
    mount();
    const row = (await screen.findByText('Theo Rossi')).closest('tr') as HTMLElement;
    expect(row.textContent).not.toContain('…');
  });

  it('signs a user out everywhere from the row menu', async () => {
    const api = mount();
    const row = (await screen.findByText('Ada Marlowe')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    expect(within(row).getByRole('menuitem', { name: 'Impersonate' })).toBeTruthy();
    fireEvent.click(within(row).getByRole('menuitem', { name: 'Sign out everywhere' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Sign ada@example.com out everywhere?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST' && c.path === `/users/${ADA.id}/sign-out`)).toBe(true));
  });

  it('opens with the online, total and weekly new user figures', async () => {
    mount();
    const strip = await screen.findByRole('group', { name: 'Users now' });
    await waitFor(() => expect(within(strip).getByText('21')).toBeTruthy());
    expect(within(strip).getByText('5')).toBeTruthy();
    expect(within(strip).getByText('2')).toBeTruthy();
  });

  it('sends a reach filter from the URL to the users endpoint and shows it as a select', async () => {
    const api = mount('/users?reach=email');
    await screen.findByText('Ada Marlowe');
    await waitFor(() => expect(api.calls.some((c) => c.path === '/users' && c.search.get('reach') === 'email')).toBe(true));
    expect(screen.getByRole('combobox', { name: 'Reach' })).toBeTruthy();
  });
});

describe('newUserWeeks', () => {
  it('compares the last 7 days with the 7 days before', () => {
    expect(newUserWeeks(BUCKETS)).toEqual({ current: 21, prior: 7 });
  });

  it('gives no prior week when the buckets cover less than 14 days', () => {
    expect(newUserWeeks(BUCKETS.slice(-10))).toEqual({ current: 21, prior: null });
  });
});

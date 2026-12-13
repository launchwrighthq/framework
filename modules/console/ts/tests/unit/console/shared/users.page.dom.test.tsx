// The users page `/users`: the row action is a quiet button, the status reads as a tone, a user
// without an email shows the two ends of the id, and a linked filter such as `reach` reaches the endpoint.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import * as usersPage from '../../../../src/console/shared/users.page.tsx';
import { ConsoleApp, createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const USER = { id: '0190f0f0-aaaa-7000-8000-00000000beef', email: null, displayName: 'Ada', status: 'active', createdAt: '2026-11-21T09:00:00.000Z' };

function mount(path = '/users') {
  const api = fakeApi([
    (c) => (c.path === '/me' ? { body: meOf(['console.enter', 'users.read', 'auth.impersonate'], { modules: ['auth'] }) } : undefined),
    (c) => (c.path === '/users' ? { body: { rows: [USER], total: 1 } } : undefined),
    preferenceRoutes,
  ]);
  render(<ConsoleApp pages={[{ module: 'auth', page: usersPage }]} client={api.client} history={createMemoryHistory(path)} staleBundle={false} />);
  return api;
}

describe('Users page', () => {
  it('draws the impersonate action as a secondary button', async () => {
    mount();
    const action = await screen.findByRole('button', { name: 'Impersonate' });
    expect(action.classList.contains('lw-button--secondary')).toBe(true);
    expect(action.classList.contains('lw-button--sm')).toBe(true);
  });

  it('shows the two ends of the id for a user without an email', async () => {
    mount();
    const row = (await screen.findByText('Ada')).closest('tr') as HTMLElement;
    const id = within(row).getByTitle(USER.id);
    expect(id.textContent).toBe('0190…beef');
    expect(within(row).getByText('active').closest('[data-tone]')?.getAttribute('data-tone')).toBe('success');
  });

  it('offers a search box for users', async () => {
    mount();
    expect(await screen.findByPlaceholderText('Search users')).toBeTruthy();
  });

  it('sends a reach filter from the URL to the users endpoint and shows it as a select', async () => {
    const api = mount('/users?reach=email');
    await screen.findByText('Ada');
    await waitFor(() => expect(api.calls.some((c) => c.path === '/users' && c.search.get('reach') === 'email')).toBe(true));
    expect(screen.getByRole('combobox', { name: 'Reach' })).toBeTruthy();
  });
});

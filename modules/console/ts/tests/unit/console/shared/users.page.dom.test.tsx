// The users page `/users`: the row action is a quiet button, the status reads as a tone, and a user
// without an email shows the two ends of the id.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import * as usersPage from '../../../../src/console/shared/users.page.tsx';
import { ConsoleApp, createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const USER = { id: '0190f0f0-aaaa-7000-8000-00000000beef', email: null, displayName: 'Ada', status: 'active', createdAt: '2026-11-21T09:00:00.000Z' };

function mount() {
  const api = fakeApi([
    (c) => (c.path === '/me' ? { body: meOf(['console.enter', 'users.read', 'auth.impersonate'], { modules: ['auth'] }) } : undefined),
    (c) => (c.path === '/users' ? { body: { rows: [USER], total: 1 } } : undefined),
    preferenceRoutes,
  ]);
  render(<ConsoleApp pages={[{ module: 'auth', page: usersPage }]} client={api.client} history={createMemoryHistory('/users')} staleBundle={false} />);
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
});

// The user page `/users/:id`: the account of `auth`, the tabs of `auth`, and a tab that another
// module adds through `ConsoleApp` `userTabs` when that module is installed and its leaf is held.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import * as userPage from '../../../../src/console/shared/user.page.tsx';
import { ConsoleApp, createMemoryHistory, defineUserTab } from '../../../../src/react/index.mts';
import { fakeApi, meOf, MODULES, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const USER = '0190f0f0-0000-7000-8000-0000000000aa';
const DETAIL = { id: USER, email: 'ann@example.com', displayName: 'Ann', status: 'active', createdAt: '2026-03-01T10:00:00.000Z', sessions: { live: 2, lastSeenAt: null } };
const DEVICE = { id: 'd1', name: 'Work laptop', surface: 'web', browser: 'Firefox', os: 'Linux', sessionCount: 2, lastSeenAt: '2026-03-02T10:00:00.000Z' };
const SESSION = { id: 's1', method: 'email-otp', device: 'Firefox on Linux', ip: '203.0.113.7', country: 'PT', lastSeenAt: '2026-03-02T10:00:00.000Z' };

function Notes({ userId }: { userId: string }): ReactNode {
  return <p>Notes of {userId}</p>;
}
const notesTab = defineUserTab({ id: 'notes', label: 'Notes', module: 'notes', permission: 'notes.read', order: 30, component: Notes });

function mount(permissions: string[], modules: string[], path = `/users/${USER}`) {
  const api = fakeApi([
    (c) => (c.path === '/me' ? { body: meOf(['console.enter', ...permissions], { modules }) } : undefined),
    (c) => (c.path === `/users/${USER}` ? { body: DETAIL } : undefined),
    (c) => (c.path === `/users/${USER}/devices` ? { body: { rows: [DEVICE], timezone: 'UTC' } } : undefined),
    (c) => (c.path === '/sessions' && c.search.get('userId') === USER ? { body: { rows: [SESSION], total: 1 } } : undefined),
    preferenceRoutes,
  ]);
  const history = createMemoryHistory(path);
  render(<ConsoleApp pages={[{ module: 'auth', page: userPage }]} userTabs={[notesTab]} client={api.client} history={history} />);
  return { api, history };
}

const tabNames = async (): Promise<string[]> => within(await screen.findByRole('tablist', { name: 'User tabs' })).getAllByRole('tab').map((t) => t.textContent ?? '');

describe('User page', () => {
  it('shows the account and the devices tab of the user first', async () => {
    mount(['users.read'], MODULES);
    expect(await screen.findByText('ann@example.com')).toBeTruthy();
    expect(await tabNames()).toEqual(['Devices']);
    const row = (await screen.findByText(DEVICE.name)).closest('tr');
    expect([...(row?.querySelectorAll('td') ?? [])].map((c) => c.textContent)).toEqual([DEVICE.name, DEVICE.surface, String(DEVICE.sessionCount), DEVICE.lastSeenAt]);
  });

  it('adds the tab of an installed module in tab order and opens it', async () => {
    const { history } = mount(['users.read', 'auth.revoke', 'notes.read'], [...MODULES, 'notes']);
    expect(await tabNames()).toEqual(['Devices', 'Sessions', 'Notes']);
    fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(await screen.findByText(`Notes of ${USER}`)).toBeTruthy();
    expect(history.location().search).toBe('?tab=notes');
  });

  it('leaves out the tab of a module that is not installed or a leaf that is not held', async () => {
    mount(['users.read', 'auth.revoke', 'notes.read'], MODULES);
    expect(await tabNames()).toEqual(['Devices', 'Sessions']);
    cleanup();
    mount(['users.read'], [...MODULES, 'notes']);
    expect(await tabNames()).toEqual(['Devices']);
  });

  it('opens the tab that the query names', async () => {
    mount(['users.read', 'auth.revoke'], MODULES, `/users/${USER}?tab=sessions`);
    const row = (await screen.findByText(SESSION.ip)).closest('tr');
    expect([...(row?.querySelectorAll('td') ?? [])].map((c) => c.textContent)).toEqual([SESSION.device, SESSION.ip, SESSION.country, SESSION.method, SESSION.lastSeenAt]);
  });
});

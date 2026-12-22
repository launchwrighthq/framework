// The modals tab on the user page of the console: `modalsUserTabs` given to `ConsoleApp` mounts
// `UserModals` as a tab of `/users/:id` when `modals` is installed.
import { ConsoleApp, createMemoryHistory, genericPages, type Me } from '@launchwrighthq/console/react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { modalsUserTabs } from '../../../../src/console/services/pages.mts';
import { fakeConsole } from '../../../support/console.tsx';

afterEach(() => cleanup());

const TENANT = '0190f0f0-0000-7000-8000-000000000001';
const USER = '0190f0f0-0000-7000-8000-0000000000aa';
const SHOW = { showId: 's1', at: '2026-03-01T10:00:00.000Z', modal: 'offer', abtest: 'copy', variant: 'b', outcome: 'secondary', surface: 'web', closedAt: null };

function meOf(modules: string[]): Me {
  return {
    actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
    permissions: ['console.enter', 'modals.read', 'users.read'],
    tenant: { id: TENANT },
    environment: 'production',
    version: '1.4.0',
    release: 'r1',
    modules,
  };
}

async function mount(modules: string[]): Promise<void> {
  const api = fakeConsole({
    '/me': meOf(modules),
    [`/users/${USER}`]: { id: USER, email: 'ann@example.com', displayName: 'Ann', status: 'active', createdAt: SHOW.at, sessions: { live: 0, lastSeenAt: null } },
    [`/users/${USER}/devices`]: { rows: [], timezone: 'UTC' },
    [`/users/${USER}/modals`]: { rows: [SHOW] },
  });
  render(<ConsoleApp pages={await genericPages()} userTabs={modalsUserTabs} client={api.client} history={createMemoryHistory(`/users/${USER}?tab=modals`)} />);
  await screen.findByRole('navigation', { name: 'Console navigation' });
  // The chunk of the user page arrives in real time, and a dom test waits in fake time.
  await vi.dynamicImportSettled();
}

describe('modalsUserTabs', () => {
  it('shows the modals of the user in a tab of the user page', async () => {
    await mount(['auth', 'console', 'modals']);
    const tabs = within(await screen.findByRole('tablist', { name: 'User tabs' })).getAllByRole('tab');
    expect(tabs.map((t) => [t.textContent, t.getAttribute('aria-selected')])).toEqual([
      ['Devices', 'false'],
      ['Modals', 'true'],
    ]);
    const row = (await screen.findByText(SHOW.modal)).closest('tr') as HTMLElement;
    expect([...row.querySelectorAll('td')].slice(1).map((c) => c.textContent)).toEqual([SHOW.modal, SHOW.variant, SHOW.outcome, SHOW.surface]);
    expect(row.querySelector('time')?.getAttribute('datetime')).toBe(SHOW.at);
  });

  it('adds no tab when modals is not installed', async () => {
    await mount(['auth', 'console']);
    const tabs = within(await screen.findByRole('tablist', { name: 'User tabs' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Devices']);
  });
});

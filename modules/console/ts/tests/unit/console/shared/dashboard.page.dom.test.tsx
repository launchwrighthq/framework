// The dashboard `/`: the live counters of the header and the figures of the day over the widget board.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import Dashboard from '../../../../src/console/shared/dashboard.page.tsx';
import { loadWorldMap } from '../../../../src/console/shared/realtime.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, MODULES, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

beforeAll(async () => {
  await loadWorldMap();
});
afterEach(() => cleanup());

const ONLINE = 9;
const PENDING = 4;

function mount() {
  const api = fakeApi([
    (c) => (c.path === '/online' ? { body: { count: ONLINE, rows: [] } } : undefined),
    (c) => (c.path === '/approvals/count' ? { body: { pending: PENDING } } : undefined),
    (c) => (c.path === '/users' ? { body: { rows: [], total: 120 } } : undefined),
    (c) => (c.path === '/audit' ? { body: { rows: [] } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['console.analytics.read', 'approvals.read', 'users.read', 'audit.read'], { modules: [...MODULES, 'approvals'] })} client={api.client} history={createMemoryHistory('/')}>
      <Dashboard />
    </WithConsole>,
  );
}

describe('Dashboard page', () => {
  it('shows the online and the waiting approval counters in the header', async () => {
    mount();
    expect(await screen.findByRole('img', { name: `Online now: ${ONLINE}` })).toBeTruthy();
    expect(await screen.findByRole('img', { name: `Waiting approvals: ${PENDING}` })).toBeTruthy();
  });

  it('opens with the figures of the day', async () => {
    mount();
    const strip = await screen.findByRole('group', { name: 'Today' });
    await waitFor(() => expect(within(strip).getByText('120')).toBeTruthy());
    expect(within(strip).getByText(String(ONLINE))).toBeTruthy();
    expect(within(strip).getByText(String(PENDING))).toBeTruthy();
  });

  it('says that the recent changes widget has no entry', async () => {
    mount();
    expect(await screen.findByText('No changes in this range')).toBeTruthy();
  });
});

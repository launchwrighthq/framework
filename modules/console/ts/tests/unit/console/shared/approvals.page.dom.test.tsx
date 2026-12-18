// The approvals page `/approvals`: the count per state over the queue, the state chips, the person of
// a request, and the badge count of the sidebar entry.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Approvals, { meta } from '../../../../src/console/shared/approvals.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const ADA = '0190f0f0-aaaa-7000-8000-00000000beef';
const REQUEST = { id: 'a-1', kind: 'partners.bot', payload: {}, state: 'pending', requestedBy: ADA, reviewedBy: null, reason: null, lastError: null, createdAt: '2026-12-01T09:00:00.000Z', decidedAt: null };
const TOTALS: Record<string, number> = { pending: 3, approved: 7, rejected: 1, cancelled: 0 };

function mount() {
  const api = fakeApi([
    (c) => (c.method === 'GET' && c.path === '/approvals/kinds' ? { body: [{ kind: 'partners.bot', permission: 'partners.bots' }] } : undefined),
    (c) => {
      if (c.method !== 'GET' || c.path !== '/approvals') return undefined;
      const state = c.search.get('state') ?? '';
      return { body: { rows: state === '' || state === 'pending' ? [REQUEST] : [], total: c.search.get('pageSize') === '1' ? (TOTALS[state] ?? 0) : 1 } };
    },
    (c) => (c.method === 'GET' && c.path === `/users/${ADA}` ? { body: { id: ADA, email: 'ada@example.com', displayName: 'Ada Marlowe' } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['approvals.read', 'users.read'])} client={api.client} history={createMemoryHistory('/approvals')}>
      <Approvals />
    </WithConsole>,
  );
  return api;
}

describe('Approvals page', () => {
  it('counts the requests of each state over the grid', async () => {
    mount();
    const strip = await screen.findByRole('group', { name: 'Approval requests' });
    await waitFor(() => expect(within(strip).getByText(String(TOTALS.approved))).toBeTruthy());
    expect(within(strip).getByText(String(TOTALS.pending))).toBeTruthy();
  });

  it('shows the requester as a person and the state as a pill', async () => {
    mount();
    const row = (await screen.findByText('Ada Marlowe')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Pending').closest('[data-tone]')?.getAttribute('data-tone')).toBe('warning');
  });

  it('asks again with the state of a pressed chip', async () => {
    const api = mount();
    await screen.findByText('Ada Marlowe');
    fireEvent.click(within(screen.getByRole('group', { name: 'State' })).getByRole('button', { name: 'Rejected' }));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/approvals' && c.search.get('state') === 'rejected' && c.search.get('pageSize') !== '1')).toBe(true));
  });
});

describe('the approvals sidebar entry', () => {
  it('reads its badge count from the pending count', async () => {
    const api = fakeApi([(c) => (c.path === '/approvals/count' ? { body: { pending: 4 } } : undefined)]);
    expect(await meta.navCount?.(api.client, new AbortController().signal)).toBe(4);
  });
});

// The campaign list: each campaign with its state actions, and the stats drawer per group.
import type { ConsoleClient, Query } from '@launchwrighthq/console/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CampaignView, StatsView } from '../../../../src/index.mts';
import Broadcasts from '../../../../src/console/services/broadcasts.page.tsx';
import { makeWords } from '../../../../src/testing/index.mts';
import { fakeConsole, WithConsole } from '../../../support/console.tsx';

afterEach(() => cleanup());

const CAMPAIGN: CampaignView = {
  id: '0190f0f0-0000-7000-8000-0000000000c1',
  name: 'Spring news',
  state: 'sending',
  channels: ['telegram', 'in-app'],
  audience: { criteria: {} },
  words: makeWords({ en: 'Hello' }),
  abtest: 'spring',
  groupWords: null,
  sendAt: '2026-11-13T09:00:00.000Z',
  startedAt: '2026-11-13T09:00:00.000Z',
  pausedAt: null,
  finishedAt: null,
  recipientCount: 3,
  queuedCount: 3,
  createdAt: '2026-11-13T08:00:00.000Z',
};

const figures = (sent: number, opened: number, converted: number) => ({ sent, failed: 0, pending: 0, cancelled: 0, opened, converted });

const STATS: StatsView = {
  state: 'sending',
  recipients: 3,
  unreached: 0,
  totals: figures(3, 2, 1),
  groups: [
    { group: 'a', recipients: 2, unreached: 0, ...figures(2, 1, 0) },
    { group: 'b', recipients: 1, unreached: 0, ...figures(1, 1, 1) },
  ],
  channels: [{ channel: 'telegram', ...figures(3, 2, 1) }],
};

function show(extra: Record<string, unknown> = {}) {
  const api = fakeConsole({ '/broadcasts': { rows: [CAMPAIGN], total: 1 }, [`/broadcasts/${CAMPAIGN.id}/stats`]: STATS, ...extra });
  render(
    <WithConsole client={api.client}>
      <Broadcasts />
    </WithConsole>,
  );
  return api;
}

const cellsOf = (row: HTMLElement): string[] => within(row).getAllByRole('cell').map((c) => c.textContent ?? '');

/** The row of a campaign in the grid, found by the link of its name. */
async function campaignRow(name: string): Promise<HTMLElement> {
  const table = await screen.findByRole('table', { name: 'Campaigns' });
  return (await within(table).findByRole('link', { name })).closest('tr') as HTMLElement;
}

/** Opens the row menu of a campaign and gives its items. */
async function openMenu(name: string): Promise<HTMLElement[]> {
  const row = await campaignRow(name);
  fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
  return within(row).getAllByRole('menuitem');
}

describe('Broadcasts page', () => {
  it('lists each campaign with the actions of its state in the row menu', async () => {
    show();
    const row = await campaignRow(CAMPAIGN.name);
    expect(cellsOf(row).slice(0, 4)).toEqual([CAMPAIGN.name, 'sending', 'telegram, in-app', '3']);
    expect((await openMenu(CAMPAIGN.name)).map((item) => item.textContent)).toEqual(['Stats', 'Pause', 'Cancel']);
  });

  it('pauses a campaign through its pause route', async () => {
    const api = show({ [`POST /broadcasts/${CAMPAIGN.id}/pause`]: { ...CAMPAIGN, state: 'paused' } });
    const pause = (await openMenu(CAMPAIGN.name)).find((item) => item.textContent === 'Pause');
    fireEvent.click(pause as HTMLElement);
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST' && c.path === `/broadcasts/${CAMPAIGN.id}/pause`)).toBe(true));
  });

  it('says so when the tenant has no campaign', async () => {
    const api = fakeConsole({ '/broadcasts': { rows: [], total: 0 } });
    render(
      <WithConsole client={api.client}>
        <Broadcasts />
      </WithConsole>,
    );
    expect(await screen.findByText('No campaign yet.')).toBeTruthy();
  });

  it('draws the skeleton rows of both stats tables while the stats read', async () => {
    const api = fakeConsole({ '/broadcasts': { rows: [CAMPAIGN], total: 1 } });
    const stats = `/broadcasts/${CAMPAIGN.id}/stats`;
    const client: ConsoleClient = {
      ...api.client,
      get: <T,>(path: string, query?: Query, signal?: AbortSignal): Promise<T> => (path === stats ? new Promise<T>(() => undefined) : api.client.get<T>(path, query, signal)),
    };
    render(
      <WithConsole client={client}>
        <Broadcasts />
      </WithConsole>,
    );
    fireEvent.click((await openMenu(CAMPAIGN.name)).find((item) => item.textContent === 'Stats') as HTMLElement);
    for (const name of ['Stats per group', 'Stats per channel']) {
      const table = await screen.findByRole('table', { name });
      expect(table.getAttribute('data-state')).toBe('loading');
      expect(table.querySelector('tbody.lw-table-skeleton')).not.toBeNull();
    }
  });

  it('shows the stats of all recipients and of each group in the drawer', async () => {
    show();
    const stats = (await openMenu(CAMPAIGN.name)).find((item) => item.textContent === 'Stats');
    fireEvent.click(stats as HTMLElement);
    const table = await screen.findByRole('table', { name: 'Stats per group' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map(cellsOf)).toEqual([
      ['All', '3', '3', '0', '0', '2', '1'],
      ['a', '2', '2', '0', '0', '1', '0'],
      ['b', '1', '1', '0', '0', '1', '1'],
    ]);
  });
});

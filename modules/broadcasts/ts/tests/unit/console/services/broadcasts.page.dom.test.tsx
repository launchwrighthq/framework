// The campaign list: each campaign with its state actions, and the stats drawer per group.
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

describe('Broadcasts page', () => {
  it('lists each campaign with the actions of its state', async () => {
    show();
    const row = (await screen.findByRole('rowheader', { name: 'Spring news' })).closest('tr') as HTMLElement;
    expect(within(row).getAllByRole('cell').slice(0, 3).map((c) => c.textContent)).toEqual(['sending', 'telegram, in-app', '3']);
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(['Stats', 'Pause', 'Cancel']);
  });

  it('pauses a campaign through its pause route', async () => {
    const api = show({ [`POST /broadcasts/${CAMPAIGN.id}/pause`]: { ...CAMPAIGN, state: 'paused' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await screen.findByRole('rowheader', { name: 'Spring news' });
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST' && c.path === `/broadcasts/${CAMPAIGN.id}/pause`)).toBe(true));
  });

  it('shows the stats per group in the drawer', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Stats' }));
    const table = await screen.findByRole('table', { name: 'Stats per group' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      ['3', '3', '0', '0', '2', '1'],
      ['2', '2', '0', '0', '1', '0'],
      ['1', '1', '0', '0', '1', '1'],
    ]);
  });
});

/** @jsxImportSource react */
// The Bots tab of the Links page in jsdom: the bots with their state and figures, the cap, the empty
// state, the row menu and the switch that mounts the tab.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { BOTS, REQUESTED_ID } from '../../../support/console/bot-pages.mts';
import { ALL_LEAVES } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const BOTS_ON = { features: ['bots'] };
const ANSWERS: Answers = { 'GET /bots': BOTS, [`DELETE /bots/${REQUESTED_ID}`]: BOTS.rows[2] };

describe('Bots tab', () => {
  it('answers not found while the bots switch is off', async () => {
    mountPartner('/links/bots', ALL_LEAVES, ANSWERS, { features: [] });
    expect(await screen.findByText('This page does not exist, or you cannot open it.')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Bots' })).toBeNull();
  });

  it('draws each bot with its state, default link and figures', async () => {
    mountPartner('/links/bots', ALL_LEAVES, ANSWERS, BOTS_ON);
    const grid = await screen.findByRole('table', { name: 'Bots' });
    const live = (await within(grid).findByText('Midnight Files')).closest('tr');
    expect(cells(live).slice(1, 6)).toEqual(['Active', 'c9', '1,284', '1,102', '412']);
    const waiting = within(grid).getByText('Cold Case Diaries').closest('tr');
    expect(cells(waiting).slice(1, 6)).toEqual(['Pending review', '-', '-', '-', '-']);
    expect(within(grid).getByText('suggested @coldcasediaries_bot')).toBeTruthy();
    expect(screen.getByText('3 of 5 bots')).toBeTruthy();
  });

  it('shows the empty state with Request a bot when the partner has no bot', async () => {
    mountPartner('/links/bots', ALL_LEAVES, { 'GET /bots': { ...BOTS, rows: [], live: 0 } }, BOTS_ON);
    const empty = (await screen.findByText('No bots yet.')).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="bot"]')).not.toBeNull();
    expect(within(empty).getByRole('button', { name: 'Request a bot' })).toBeTruthy();
  });

  it('withdraws a request from the row menu after a confirm', async () => {
    const calls = mountPartner('/links/bots', ALL_LEAVES, ANSWERS, BOTS_ON);
    const grid = await screen.findByRole('table', { name: 'Bots' });
    const row = (await within(grid).findByText('Cold Case Diaries')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Withdraw request' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === `/bots/${REQUESTED_ID}`)).toBe(true));
  });

  it('hides Request a bot and Edit from a member without links.write', async () => {
    mountPartner('/links/bots', ['links.read'], ANSWERS, BOTS_ON);
    const grid = await screen.findByRole('table', { name: 'Bots' });
    const row = (await within(grid).findByText('Midnight Files')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open bot page']);
    expect(screen.queryByRole('button', { name: 'Request a bot' })).toBeNull();
  });
});

/** @jsxImportSource react */
// The Links page of the partner console in jsdom: the count and the cap, the warning of a missing
// parameter, the address cell, the link dialog and the row menu.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { ALL_LEAVES, LINK_OPTIONS, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const LINK = makeLink();
const LIST = { rows: [LINK], live: 1, max: 100, missingParams: 12, currency: 'USD' };
const ANSWERS: Answers = {
  'GET /links': LIST,
  'GET /links/options': LINK_OPTIONS,
  'POST /links': makeLink({ id: '0190f0f0-0000-7000-8000-00000000a002', code: 2, name: 'Spring' }),
  [`POST /links/${LINK.id}/archive`]: makeLink({ archivedAt: '2026-12-13T10:00:00.000Z' }),
};

describe('Links page', () => {
  it('shows the count against the cap and the warning of a missing parameter', async () => {
    mountPartner('/links', ALL_LEAVES, ANSWERS);
    expect(await screen.findByText('1 of 100')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('12 users came without a required parameter.');
  });

  it('draws one row per link with its first address, offer and figures', async () => {
    mountPartner('/links', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Links' });
    const row = (await within(grid).findByText('YouTube description')).closest('tr');
    expect(cells(row).slice(1, 8)).toEqual(['Direct, main page', 'https://podcasts.example/?ref=p_abcCopy+1', 'Free month', '301', '214', '$4,410.75', 'Dec 12']);
  });

  it('makes a link from the dialog with the click id parameter', async () => {
    const calls = mountPartner('/links', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'New link' }));
    const dialog = await screen.findByRole('dialog', { name: 'New tracking link' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Spring' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create link' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/links')?.body).toMatchObject({ name: 'Spring', kind: 'direct', target: null, offer: null, params: [{ name: 'click_id', enabled: true, required: false }] }));
  });

  it('deletes a link softly from the row menu after a confirm', async () => {
    const calls = mountPartner('/links', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Links' });
    fireEvent.click(within(grid).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === `/links/${LINK.id}/archive`)).toBe(true));
  });

  it('lists every address of a link in the addresses dialog', async () => {
    mountPartner('/links', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'All addresses of YouTube description' }));
    const dialog = await screen.findByRole('dialog', { name: 'Addresses of YouTube description' });
    expect(within(dialog).getByText('https://t.me/podcasts_bot/app?startapp=r_p_abc')).toBeTruthy();
  });

  it('hides the writes from a member without links.write', async () => {
    mountPartner('/links', ['links.read'], ANSWERS);
    await screen.findByRole('table', { name: 'Links' });
    expect(screen.queryByRole('button', { name: 'New link' })).toBeNull();
  });
});

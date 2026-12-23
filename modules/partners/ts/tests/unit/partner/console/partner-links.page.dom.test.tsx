/** @jsxImportSource react */
// The Links page of the partner console in jsdom: the count and the cap, the warning of a missing
// parameter, the tags and the address cell, the Tags filter, the empty grid, the link dialog and the
// row menu.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner, shownCells } from '../../../support/console.tsx';
import { TAGS } from '../../../support/console/integration-pages.mts';
import { PAYMENT_KEYS, withoutKeys } from '../../../support/console/hidden-figures.mts';
import { ALL_LEAVES, LINK_OPTIONS, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const LINK = makeLink();
const LIST = { rows: [LINK], live: 1, max: 100, missingParams: 12, currency: 'USD' };
const ANSWERS: Answers = {
  'GET /links': LIST,
  'GET /links/options': LINK_OPTIONS,
  'GET /tags': TAGS,
  'PUT /tags/rows': { rows: [] },
  'POST /links': makeLink({ id: '0190f0f0-0000-7000-8000-00000000a002', code: 2, name: 'Spring' }),
  [`POST /links/${LINK.id}/archive`]: makeLink({ archivedAt: '2026-12-13T10:00:00.000Z' }),
};

describe('Links page', () => {
  it('shows the count against the cap and the warning of a missing parameter', async () => {
    mountPartner('/links', ALL_LEAVES, ANSWERS);
    expect(await screen.findByText('1 of 100')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('12 users came without a required parameter.');
  });

  it('draws one row per link with its tags, first address, offer and figures', async () => {
    mountPartner('/links', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Links' });
    const row = (await within(grid).findByText('YouTube description')).closest('tr');
    expect(shownCells(row).slice(1, 9)).toEqual(['Direct, main page', 'tracker', 'https://podcasts.example/?ref=p_abc&click_id={click_id}Copy+1', 'Free month, 0 taken', '301', '214', '$4,410.75', 'Dec 12, 2026, 10:00:00 AM UTC']);
  });

  it('draws no revenue column for rows without a revenue', async () => {
    mountPartner('/links', ALL_LEAVES, { ...ANSWERS, 'GET /links': withoutKeys(LIST, PAYMENT_KEYS) });
    const grid = await screen.findByRole('table', { name: 'Links' });
    const row = (await within(grid).findByText('YouTube description')).closest('tr');
    expect(shownCells(row).slice(5, 8)).toEqual(['301', '214', 'Dec 12, 2026, 10:00:00 AM UTC']);
    expect(within(grid).queryByText('Net revenue')).toBeNull();
  });

  it('asks the server for the links of the tag that the Tags filter names', async () => {
    const calls = mountPartner('/links', ALL_LEAVES, ANSWERS);
    const filter = await screen.findByLabelText('Tags');
    await waitFor(() => expect(within(filter).getAllByRole('option').map((o) => o.textContent)).toContain('q4'));
    fireEvent.change(filter, { target: { value: 'q4' } });
    await waitFor(() => expect(calls.some((c) => c.method === 'GET' && c.path === '/links' && c.query.tag === 'q4')).toBe(true));
  });

  it('sets the tags of a link from the tag editor of its row', async () => {
    const calls = mountPartner('/links', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Links' });
    fireEvent.click(await within(grid).findByRole('button', { name: 'tracker' }));
    const editor = await screen.findByRole('dialog', { name: 'Tags of YouTube description' });
    fireEvent.click(within(editor).getByLabelText('q4'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/tags/rows')?.body).toEqual({ kind: 'links', rowId: LINK.id, names: ['tracker', 'q4'] }));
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
    expect(within(dialog).getByText('https://t.me/podcasts_bot/app?startapp=p_abc__c_{click_id}')).toBeTruthy();
  });

  it('shows the empty grid with the link icon and New link, and no New link under a tag filter', async () => {
    mountPartner('/links', ALL_LEAVES, { ...ANSWERS, 'GET /links': { ...LIST, rows: [], live: 0, missingParams: 0 } });
    const empty = (await screen.findByText('No links yet.')).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="link"]')).not.toBeNull();
    expect(within(empty).getByRole('button', { name: 'New link' })).toBeTruthy();
    const filter = screen.getByLabelText('Tags');
    await waitFor(() => expect(within(filter).getAllByRole('option').map((o) => o.textContent)).toContain('q4'));
    fireEvent.change(filter, { target: { value: 'q4' } });
    await waitFor(() => expect(within(screen.getByText('No links yet.').closest('.lw-console-empty') as HTMLElement).queryByRole('button', { name: 'New link' })).toBeNull());
  });

  it('hides the writes from a member without links.write', async () => {
    mountPartner('/links', ['links.read'], ANSWERS);
    await screen.findByRole('table', { name: 'Links' });
    expect(screen.queryByRole('button', { name: 'New link' })).toBeNull();
  });
});

/** @jsxImportSource react */
// The Campaigns page of the partner console in jsdom: the performance tiles, one row per campaign,
// the "no lead on these days" note, the filters, the row menu and the tags of a row.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner, shownCells } from '../../../support/console.tsx';
import { CAMPAIGN_ID, CAMPAIGN_LIST, ENDED, LINK_2, makeCampaignPage } from '../../../support/console/campaign-pages.mts';
import { TAGS } from '../../../support/console/integration-pages.mts';
import { EARNING_KEYS, PAYMENT_KEYS, withoutKeys } from '../../../support/console/hidden-figures.mts';
import { ALL_LEAVES, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = {
  'GET /campaigns': CAMPAIGN_LIST,
  'GET /links': { rows: [makeLink(), LINK_2], live: 2, max: 100, missingParams: 0, currency: 'USD' },
  'GET /tags': TAGS,
  'PUT /tags/rows': { rows: [] },
};

describe('Campaigns page', () => {
  it('mounts no Campaigns page while the campaigns switch is off', async () => {
    mountPartner('/campaigns', ALL_LEAVES, ANSWERS, { features: [] });
    expect(await screen.findByText('This page does not exist, or you cannot open it.')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Campaigns' })).toBeNull();
  });

  it('shows the totals of the listed campaigns as performance tiles', async () => {
    mountPartner('/campaigns', ALL_LEAVES, ANSWERS);
    const tiles = await screen.findByRole('group', { name: 'Performance' });
    expect(within(tiles).getByText('$1,980.00')).toBeTruthy();
    expect(within(tiles).getByText('2 campaigns')).toBeTruthy();
    expect(within(tiles).getByText('+$124.60')).toBeTruthy();
    expect(within(tiles).getByText('+13.2%')).toBeTruthy();
  });

  it('draws one row per campaign with its state, days and figures', async () => {
    mountPartner('/campaigns', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    const row = (await within(grid).findByText('Winter push')).closest('tr');
    expect(shownCells(row).slice(2, 14)).toEqual(['Running', 'Nov 20 to now25 days', '2', '$1,860.00', '412', '$4.51', '58', '$32.07', '$2,104.60', '+13.2%', '113.2%', 'Nov 19, 2026, 10:00:00 AM UTC']);
  });

  it('draws the spend and the leads alone for an answer without payers and earnings', async () => {
    mountPartner('/campaigns', ALL_LEAVES, { ...ANSWERS, 'GET /campaigns': withoutKeys(CAMPAIGN_LIST, [...PAYMENT_KEYS, ...EARNING_KEYS]) });
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    const row = (await within(grid).findByText('Winter push')).closest('tr');
    expect(shownCells(row).slice(2, 9)).toEqual(['Running', 'Nov 20 to now25 days', '2', '$1,860.00', '412', '$4.51', 'Nov 19, 2026, 10:00:00 AM UTC']);
    const tiles = screen.getByRole('group', { name: 'Performance' });
    expect(within(tiles).getByText('$1,980.00')).toBeTruthy();
    for (const word of ['CAC', 'ROI', 'ROAS', 'Profit', 'NaN']) expect(tiles.textContent).not.toContain(word);
  });

  it('explains a campaign with no lead whose links had leads outside its days', async () => {
    mountPartner('/campaigns', ALL_LEAVES, ANSWERS);
    const note = await screen.findByRole('button', { name: 'Why Newsletter swap has no lead' });
    expect(note.getAttribute('aria-describedby')).not.toBeNull();
  });

  it('asks the server for archived campaigns and the campaigns of a tag', async () => {
    const calls = mountPartner('/campaigns', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByLabelText('Show archived'));
    await waitFor(() => expect(calls.some((c) => c.path === '/campaigns' && c.query.archived === 'true')).toBe(true));
    const filter = screen.getByLabelText('Tags');
    await waitFor(() => expect(within(filter).getAllByRole('option').map((o) => o.textContent)).toContain('q4'));
    fireEvent.change(filter, { target: { value: 'q4' } });
    await waitFor(() => expect(calls.some((c) => c.path === '/campaigns' && c.query.tag === 'q4')).toBe(true));
  });

  it('keeps only the campaigns of the link that the Links filter names', async () => {
    mountPartner('/campaigns', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    await within(grid).findByText('Winter push');
    const filter = screen.getByLabelText('Links');
    await waitFor(() => expect(within(filter).getAllByRole('option')).toHaveLength(3));
    fireEvent.change(filter, { target: { value: makeLink().id } });
    await waitFor(() => expect(within(grid).queryByText(ENDED.name)).toBeNull());
  });

  it('opens the campaign page from the row menu', async () => {
    mountPartner('/campaigns', ALL_LEAVES, { ...ANSWERS, [`GET /campaigns/${CAMPAIGN_ID}`]: makeCampaignPage() });
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    const row = (await within(grid).findByText('Winter push')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open', 'Edit', 'Import spend']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }));
    expect(await screen.findByRole('table', { name: 'By lead day' })).toBeTruthy();
  });

  it('sets the tags of a campaign from the tag editor of its row', async () => {
    const calls = mountPartner('/campaigns', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    fireEvent.click(await within(grid).findByRole('button', { name: 'q4' }));
    const editor = await screen.findByRole('dialog', { name: 'Tags of Winter push' });
    fireEvent.click(within(editor).getByLabelText('tracker'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/tags/rows')?.body).toEqual({ kind: 'campaigns', rowId: CAMPAIGN_ID, names: ['q4', 'tracker'] }));
  });

  it('hides the writes from a member without campaigns.write', async () => {
    mountPartner('/campaigns', ['campaigns.read', 'links.read'], ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    const row = (await within(grid).findByText('Winter push')).closest('tr') as HTMLElement;
    expect(screen.queryByRole('button', { name: 'New campaign' })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open']);
  });
});

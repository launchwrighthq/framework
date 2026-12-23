/** @jsxImportSource react */
// One campaign page of the partner console in jsdom: the head, the tiles of the range, the funnel
// with the spend over each step, the payback day, the network figures and the tables.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { CAMPAIGN_ID, LINK_2, makeCampaign, makeCampaignPage } from '../../../support/console/campaign-pages.mts';
import { EARNING_KEYS, PAYMENT_KEYS, withoutKeys } from '../../../support/console/hidden-figures.mts';
import { ALL_LEAVES, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const NETWORK = { impressions: 284310, clicks: 6912, ctrBp: 243, cpcMinor: 27, cpmMinor: 654, clickToLeadBp: 596 };
const ANSWERS: Answers = {
  [`GET /campaigns/${CAMPAIGN_ID}`]: makeCampaignPage(),
  'GET /links': { rows: [makeLink(), LINK_2], live: 2, max: 100, missingParams: 0, currency: 'USD' },
};
const PAGE = `/campaigns/${CAMPAIGN_ID}`;

describe('Campaign page', () => {
  it('heads the page with the state, the spend source, each link and the days', async () => {
    mountPartner(PAGE, ALL_LEAVES, ANSWERS);
    expect(await screen.findByRole('heading', { name: 'Winter push' })).toBeTruthy();
    expect(screen.getByText('Manual spend')).toBeTruthy();
    expect(screen.getAllByText('c5 Instagram bio')).toHaveLength(2);
    expect(screen.getByText(/^Nov 20 to now, 25 days/)).toBeTruthy();
    expect(screen.queryByText('Operator view')).toBeNull();
  });

  it('shows the budget under the spend and leaves our figures out', async () => {
    mountPartner(PAGE, ALL_LEAVES, ANSWERS);
    const tiles = await screen.findByRole('group', { name: 'Performance' });
    expect(within(tiles).getByText('of $2,400.00 budget')).toBeTruthy();
    expect(within(tiles).queryByText('Our net')).toBeNull();
  });

  it('reads the page again in the range that the viewer picks', async () => {
    const calls = mountPartner(PAGE, ALL_LEAVES, ANSWERS);
    fireEvent.change(await screen.findByLabelText('Range of the figures'), { target: { value: '7d' } });
    await waitFor(() => expect(calls.some((c) => c.path === PAGE && c.query.range === '7d')).toBe(true));
  });

  it('gives the spend over each step of the funnel and the payback day', async () => {
    mountPartner(PAGE, ALL_LEAVES, ANSWERS);
    const funnel = await screen.findByRole('table', { name: 'Link funnel' });
    expect(cells(funnel.querySelectorAll('tbody tr')[1] ?? null)).toEqual(['Registered', '412', '6.3%', '$4.51 each']);
    expect(screen.getByText('Paid back Nov 21, day 2')).toBeTruthy();
  });

  it('sums the figures by link and by lead day in a total row', async () => {
    mountPartner(PAGE, ALL_LEAVES, ANSWERS);
    const byLink = await screen.findByRole('table', { name: 'By link' });
    expect(cells(byLink.querySelector('tfoot tr'))).toEqual(['Total', '412', '100.0%', '58', '14.1%', '$2,104.60', '$5.11', '$36.29']);
    const byDay = screen.getByRole('table', { name: 'By lead day' });
    expect(cells(byDay.querySelector('tfoot tr'))).toEqual(['Total', '$126.73', '20', '$6.34', '6', '$21.12', '$220.58', '174.1%', '$11.03']);
  });

  it('keeps the spend and lead columns alone for an answer without payers and earnings', async () => {
    mountPartner(PAGE, ALL_LEAVES, { ...ANSWERS, [`GET /campaigns/${CAMPAIGN_ID}`]: withoutKeys(makeCampaignPage(), [...PAYMENT_KEYS, ...EARNING_KEYS]) });
    const byLink = await screen.findByRole('table', { name: 'By link' });
    expect(cells(byLink.querySelector('tfoot tr'))).toEqual(['Total', '412', '100.0%']);
    expect(cells(screen.getByRole('table', { name: 'By lead day' }).querySelector('tfoot tr'))).toEqual(['Total', '$126.73', '20', '$6.34']);
    const page = document.body.textContent ?? '';
    for (const word of ['Paid back', 'Paying', 'CAC', 'LTV', 'ROAS', 'NaN']) expect(page).not.toContain(word);
  });

  it('shows the network figures of an imported campaign without an Edit', async () => {
    mountPartner(PAGE, ALL_LEAVES, { ...ANSWERS, [`GET /campaigns/${CAMPAIGN_ID}`]: makeCampaignPage({ campaign: makeCampaign({ source: 'imported', network: 'meta', split: 'daily' }), network: NETWORK }) });
    const strip = await screen.findByRole('group', { name: 'Network' });
    expect(screen.getByText('Imported from Meta')).toBeTruthy();
    expect(within(strip).getByText('284,310')).toBeTruthy();
    expect(within(strip).getByText('6.0%')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

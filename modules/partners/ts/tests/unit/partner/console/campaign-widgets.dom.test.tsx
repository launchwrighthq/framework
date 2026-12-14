/** @jsxImportSource react */
// The campaign widgets of the partner Overview in jsdom: Campaigns over its range against the period
// before, Campaign over the days of one picked campaign, and the pick in the Add widget drawer.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, type ConsoleCall, mountPartner } from '../../../support/console.tsx';
import { CAMPAIGN_ID, CAMPAIGN_LIST, makeCampaign, makeCampaignPage, makeFigures } from '../../../support/console/campaign-pages.mts';
import { ALL_LEAVES, makeOverview, makeSettlements } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const PAGE = makeCampaignPage();
const OVERVIEW = makeOverview({
  campaigns: { live: 4, range: makeFigures({ spendMinor: 262159 }), prior: makeFigures({ spendMinor: 200000 }) },
  campaign: { campaign: makeCampaign(), cumulative: PAGE.cumulative, paybackDay: PAGE.paybackDay, leadDays: PAGE.leadDays.map((d) => ({ day: d.day, leads: d.leads, cplMinor: d.cplMinor })) },
});
const LAYOUT = {
  items: [
    { key: 'partner.campaigns', id: 'partner.campaigns', size: 4 },
    { key: 'partner.campaign', id: 'partner.campaign', size: 4, filters: { campaign: CAMPAIGN_ID } },
  ],
};
const ANSWERS: Answers = {
  'GET /overview': OVERVIEW,
  'GET /overview/bots': { rows: [] },
  'GET /settlements': makeSettlements(),
  'GET /links': { rows: [], live: 0, max: 100, missingParams: 0, currency: 'USD' },
  'GET /campaigns': CAMPAIGN_LIST,
  'GET /preferences/partner.dashboard': { key: 'partner.dashboard', value: LAYOUT },
  'PUT /preferences/partner.dashboard': { key: 'partner.dashboard', value: null },
};

const sections = (calls: readonly ConsoleCall[]) => calls.filter((c) => c.path === '/overview');

describe('campaign widgets', () => {
  it('sums the live campaigns over 30 days against the period before', async () => {
    const calls = mountPartner('/', ALL_LEAVES, ANSWERS);
    const widget = await screen.findByRole('region', { name: 'Campaigns' });
    expect(await within(widget).findByText('$2,621.59')).toBeTruthy();
    expect(within(widget).getByText('4 campaigns')).toBeTruthy();
    await waitFor(() => expect(sections(calls).some((c) => c.query.section === 'campaigns' && c.query.range === '30d')).toBe(true));
  });

  it('shows the picked campaign over its own days with its payback day', async () => {
    const calls = mountPartner('/', ALL_LEAVES, ANSWERS);
    const widget = await screen.findByRole('region', { name: 'Campaign' });
    expect(await within(widget).findByRole('link', { name: 'Winter push' })).toBeTruthy();
    expect(within(widget).getByText('Paid back Nov 21, day 2')).toBeTruthy();
    expect(within(widget).getByText('Nov 20 to now, 25 days, budget $2,400.00')).toBeTruthy();
    expect(sections(calls).find((c) => c.query.section === 'campaign')?.query.campaign).toBe(CAMPAIGN_ID);
  });

  it('holds Add of the Campaign widget until a campaign is picked', async () => {
    const calls = mountPartner('/', ALL_LEAVES, { ...ANSWERS, 'GET /preferences/partner.dashboard': { key: 'partner.dashboard', value: { items: [] } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add widget' }));
    const drawer = await screen.findByRole('dialog', { name: 'Add widget' });
    fireEvent.change(within(drawer).getByLabelText('Search widgets'), { target: { value: 'camp' } });
    const add = within(drawer).getByRole('button', { name: 'Add Campaign' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    const select = within(drawer).getByLabelText('Campaign');
    await within(select).findByRole('option', { name: 'Winter push' });
    fireEvent.change(select, { target: { value: CAMPAIGN_ID } });
    fireEvent.click(add);
    await waitFor(() =>
      expect((calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/partner.dashboard').at(-1)?.body as { value: unknown } | undefined)?.value).toEqual({
        items: [{ key: 'partner.campaign', id: 'partner.campaign', size: 4, filters: { campaign: CAMPAIGN_ID } }],
      }),
    );
  });

  it('leaves both widgets out of the drawer of a member without campaigns.read', async () => {
    mountPartner('/', ['overview.read'], { ...ANSWERS, 'GET /preferences/partner.dashboard': { key: 'partner.dashboard', value: { items: [] } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add widget' }));
    const drawer = await screen.findByRole('dialog', { name: 'Add widget' });
    fireEvent.change(within(drawer).getByLabelText('Search widgets'), { target: { value: 'camp' } });
    expect(within(drawer).queryAllByRole('button', { name: /^Add Campaign/ })).toEqual([]);
  });
});

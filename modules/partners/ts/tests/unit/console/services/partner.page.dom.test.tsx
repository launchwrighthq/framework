/** @jsxImportSource react */
// One partner in the operator console in jsdom: the head with the active switch, the partner tabs
// through the twin routes, and the sign-in doors of the Settings tab.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PartnerView } from '../../../../src/console/index.mts';
import { PARTNER_LEAF_NAMES } from '../../../../src/services/leaves.mts';
import { mountOperator, TENANT } from '../../../support/console.tsx';
import { CAMPAIGN_ID, CAMPAIGN_LIST, makeCampaign, makeCampaignPage, makeFigures } from '../../../support/console/campaign-pages.mts';
import { LINK_OPTIONS, makeLink, makeOverview, makeSettlements } from '../../../support/console/partner-pages.mts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const MILA: PartnerView = {
  id: '0190f0f0-0000-7000-8000-0000000000f1',
  tenantId: TENANT,
  slug: 'mila-reads',
  name: 'Mila Reads',
  status: 'active',
  house: false,
  ownerId: 'u-mila',
  ownerName: 'Mila Reyes',
  ownerEmail: null,
  members: 0,
  features: [],
  links: 0,
  users: 0,
  integrations: [],
  offers: [],
  netMinor: 0,
  grossMinor: 0,
  currency: 'USD',
  createdAt: '2026-09-03T10:00:00.000Z',
  removedAt: null,
};
const OWNER = { id: 'owner', userId: 'u-mila', name: 'Mila Reyes', email: null, owner: true, permissions: [...PARTNER_LEAF_NAMES], addedAt: MILA.createdAt, lastSeenAt: null };
const LINK = { url: 'https://partners.example.com/enter#t=abc', expiresAt: '2026-12-13T14:00:00.000Z' };
const ALL = ['partners.read', 'partners.write', 'partners.login_as'];

describe('Partner page', () => {
  it('opens on the Overview tab with the default board, read only', async () => {
    const calls = mountOperator('/partners/mila-reads', ALL, { 'GET /partners/mila-reads': MILA, 'GET /partners/mila-reads/overview': makeOverview(), 'GET /partners/mila-reads/settlements': makeSettlements() });
    expect(await screen.findByRole('region', { name: 'By link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add widget' })).toBeNull();
    await waitFor(() => expect(calls.some((c) => c.path === '/partners/mila-reads/overview' && c.query.section === 'tiles')).toBe(true));
  });

  it('shows the Links tab through the twin route of the partner', async () => {
    const calls = mountOperator('/partners/mila-reads/links', ALL, {
      'GET /partners/mila-reads': MILA,
      'GET /partners/mila-reads/links': { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' },
      'GET /partners/mila-reads/links/options': LINK_OPTIONS,
    });
    const grid = await screen.findByRole('table', { name: 'Links' });
    expect(await within(grid).findByText('YouTube description')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New link' })).toBeTruthy();
    expect(calls.some((c) => c.path === '/partners/mila-reads/links')).toBe(true);
  });

  it('shows the Settlements tab without a Request button', async () => {
    mountOperator('/partners/mila-reads/settlements', ALL, { 'GET /partners/mila-reads': MILA, 'GET /partners/mila-reads/settlements': makeSettlements() });
    await screen.findByRole('group', { name: 'Balances' });
    expect(screen.queryByRole('button', { name: 'Request' })).toBeNull();
  });

  it('shows the Members tab through the twin route of the partner', async () => {
    const calls = mountOperator('/partners/mila-reads/members', ALL, {
      'GET /partners/mila-reads': MILA,
      'GET /partners/mila-reads/members': { rows: [OWNER], leaves: [...PARTNER_LEAF_NAMES], held: [...PARTNER_LEAF_NAMES] },
    });
    expect(await screen.findByRole('heading', { name: 'Mila Reads' })).toBeTruthy();
    const grid = await screen.findByRole('table', { name: 'Members' });
    expect(within(grid).getByText('Mila Reyes')).toBeTruthy();
    expect(calls.some((c) => c.path === '/partners/mila-reads/members')).toBe(true);
    expect(screen.getByRole('button', { name: 'Add member' })).toBeTruthy();
  });

  it('asks before it turns the partner off', async () => {
    const calls = mountOperator('/partners/mila-reads/settings', ALL, { 'GET /partners/mila-reads': MILA, 'POST /partners/mila-reads/active': { ...MILA, status: 'inactive' } });
    fireEvent.click(await screen.findByRole('switch', { name: 'Active' }));
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(calls.filter((c) => c.path === '/partners/mila-reads/active').map((c) => c.body)).toEqual([{ active: false }]));
  });

  it('shows a minted sign-in link once in a dialog', async () => {
    const calls = mountOperator('/partners/mila-reads/settings', ALL, { 'GET /partners/mila-reads': MILA, 'POST /partners/mila-reads/sign-in-link': LINK });
    fireEvent.click(await screen.findByRole('button', { name: 'Sign-in link' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign-in link' });
    expect(within(dialog).getByText(LINK.url)).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/partners/mila-reads/sign-in-link']);
  });

  it('opens the Log in as link in a new window', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mountOperator('/partners/mila-reads/settings', ALL, { 'GET /partners/mila-reads': MILA, 'POST /partners/mila-reads/login-as': LINK });
    fireEvent.click(await screen.findByRole('button', { name: 'Log in as' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(LINK.url, '_blank', 'noopener'));
  });

  it('hides the sign-in doors from an operator without partners.login_as', async () => {
    mountOperator('/partners/mila-reads/settings', ['partners.read', 'partners.write'], { 'GET /partners/mila-reads': MILA });
    expect(await screen.findByRole('button', { name: 'Remove partner' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log in as' })).toBeNull();
  });

  it('shows no Campaigns tab to an operator without campaigns.read', async () => {
    mountOperator('/partners/mila-reads/overview', ALL, { 'GET /partners/mila-reads': MILA });
    await screen.findByRole('tab', { name: 'Overview' });
    expect(screen.queryByRole('tab', { name: 'Campaigns' })).toBeNull();
  });

  it('opens a campaign page of the Campaigns tab with our net and our ROAS', async () => {
    const our = makeFigures({ our: { netMinor: 631380, netPerLeadMinor: 1532, roasBp: 33950 } });
    const page = makeCampaignPage({ campaign: makeCampaign({ range: our, figures: our }), byLink: makeCampaignPage().byLink.map((r) => ({ ...r, ourNetMinor: 100 })) });
    mountOperator('/partners/mila-reads/campaigns', [...ALL, 'campaigns.read'], {
      'GET /partners/mila-reads': MILA,
      'GET /partners/mila-reads/campaigns': CAMPAIGN_LIST,
      [`GET /partners/mila-reads/campaigns/${CAMPAIGN_ID}`]: page,
    });
    const grid = await screen.findByRole('table', { name: 'Campaigns' });
    const row = (await within(grid).findByText('Winter push')).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }));
    const tiles = await screen.findByRole('group', { name: 'Performance' });
    expect(within(tiles).getByText('$6,313.80')).toBeTruthy();
    expect(within(tiles).getByText('339.5%')).toBeTruthy();
    expect(screen.getByText('Operator view')).toBeTruthy();
    expect([...screen.getByRole('table', { name: 'By link' }).querySelectorAll('th')].at(-1)?.textContent).toBe('Our net');
  });
});

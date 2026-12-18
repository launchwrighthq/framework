/** @jsxImportSource react */
// The Partners page of the operator console in jsdom: the stat strip, the rows with their state and
// money, the state filter, and the New partner dialog.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PartnerFiguresView, PartnerView } from '../../../../src/console/index.mts';
import { mountOperator, TENANT } from '../../../support/console.tsx';

afterEach(() => cleanup());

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
  members: 2,
  features: [],
  links: 3,
  users: 41,
  integrations: ['Night tracker'],
  offers: [],
  netMinor: 1248020,
  grossMinor: 1410200,
  currency: 'USD',
  createdAt: '2026-09-03T10:00:00.000Z',
  removedAt: null,
};

const FIGURES: PartnerFiguresView = {
  days: 30,
  active: 9,
  current: { partners: 3, claims: 48, confirmed: 30, earned: [{ currency: 'USD', minor: 120000 }] },
  prior: { partners: 2, claims: 40, confirmed: 30, earned: [{ currency: 'USD', minor: 150000 }] },
};

describe('Partners page', () => {
  it('opens with the program of 30 days against the 30 days before and the open requests', async () => {
    mountOperator('/partners', ['partners.read', 'approvals.read'], { 'GET /partners': { rows: [MILA], total: 1 }, 'GET /partners-figures': FIGURES, 'GET /partner-requests': { rows: [], total: 4 } });
    const strip = await screen.findByRole('group', { name: 'Partner program, last 30 days' });
    await waitFor(() => expect(within(strip).getByText('1,200.00 USD')).toBeTruthy());
    expect(within(strip).getByText('9 active now')).toBeTruthy();
    // The strip label holds the period, so each cell label stays short enough for a desktop card.
    for (const label of ['New partners', 'Claims', 'Confirmed', 'Earned']) expect(within(strip).getByText(label)).toBeTruthy();
    expect(await within(strip).findByText('4')).toBeTruthy();
    // New partners 3 against 2, claims 48 against 40, earned 1,200 against 1,500; confirmed did not change.
    expect(within(strip).getByLabelText('+50.0% against the prior period')).toBeTruthy();
    expect(within(strip).getByLabelText('+20.0% against the prior period')).toBeTruthy();
    expect(within(strip).getByLabelText('-20.0% against the prior period')).toBeTruthy();
    expect(strip.querySelectorAll('.lw-console-compare')).toHaveLength(3);
  });

  it('leaves the open requests out of the strip without approvals.read', async () => {
    mountOperator('/partners', ['partners.read'], { 'GET /partners': { rows: [MILA], total: 1 }, 'GET /partners-figures': FIGURES });
    const strip = await screen.findByRole('group', { name: 'Partner program, last 30 days' });
    await waitFor(() => expect(within(strip).getByText('48')).toBeTruthy());
    expect(within(strip).queryByText('Open requests')).toBeNull();
  });

  it('lists each partner with its owner, its state, its links, users and integrations, and its net and gross revenue', async () => {
    mountOperator('/partners', ['partners.read'], { 'GET /partners': { rows: [MILA], total: 1 } });
    const grid = await screen.findByRole('table', { name: 'Partners' });
    const row = (await within(grid).findByText('Mila Reads')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Mila Reyes')).toBeTruthy();
    expect(within(row).getByText('Active')).toBeTruthy();
    expect(within(row).getByText('3')).toBeTruthy();
    expect(within(row).getByText('41')).toBeTruthy();
    expect(within(row).getByText('Night tracker')).toBeTruthy();
    expect(within(row).getByText('Off')).toBeTruthy();
    expect(within(row).getByText('12,480.20 USD')).toBeTruthy();
    expect(within(row).getByText('gross 14,102.00 USD')).toBeTruthy();
  });

  it('gives a reader no New partner button', async () => {
    mountOperator('/partners', ['partners.read'], { 'GET /partners': { rows: [MILA], total: 1 } });
    await screen.findByRole('table', { name: 'Partners' });
    expect(screen.queryByRole('button', { name: 'New partner' })).toBeNull();
  });

  it('creates a partner from the dialog with the owner, the slug and the name', async () => {
    const calls = mountOperator('/partners', ['partners.read', 'partners.write'], { 'GET /partners': { rows: [], total: 0 }, 'POST /partners': MILA, 'GET /partners/mila-reads': MILA });
    fireEvent.click(await screen.findByRole('button', { name: 'New partner' }));
    const dialog = await screen.findByRole('dialog', { name: 'New partner' });
    fireEvent.change(within(dialog).getByLabelText('Owner account'), { target: { value: 'mila@example.com' } });
    fireEvent.change(within(dialog).getByLabelText('Slug'), { target: { value: 'mila-reads' } });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Mila Reads' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([{ owner: 'mila@example.com', slug: 'mila-reads', name: 'Mila Reads' }]));
  });

  it('keeps Create off for a slug of the wrong form', async () => {
    mountOperator('/partners', ['partners.read', 'partners.write'], { 'GET /partners': { rows: [], total: 0 } });
    fireEvent.click(await screen.findByRole('button', { name: 'New partner' }));
    const dialog = await screen.findByRole('dialog', { name: 'New partner' });
    fireEvent.change(within(dialog).getByLabelText('Owner account'), { target: { value: 'mila@example.com' } });
    fireEvent.change(within(dialog).getByLabelText('Slug'), { target: { value: '-x' } });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Mila Reads' } });
    expect((within(dialog).getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the brand of the console in the dialog only when there is more than one brand', async () => {
    const tenants = [
      { id: TENANT, name: 'podcasts' },
      { id: '0190f0f0-0000-7000-8000-000000000002', name: 'audiobooks' },
    ];
    mountOperator('/partners', ['partners.read', 'partners.write'], { 'GET /partners': { rows: [], total: 0 } }, { tenants });
    fireEvent.click(await screen.findByRole('button', { name: 'New partner' }));
    const dialog = await screen.findByRole('dialog', { name: 'New partner' });
    expect(((await within(dialog).findByLabelText('Brand')) as HTMLInputElement).value).toBe('podcasts (default)');
    cleanup();
    mountOperator('/partners', ['partners.read', 'partners.write'], { 'GET /partners': { rows: [], total: 0 } });
    fireEvent.click(await screen.findByRole('button', { name: 'New partner' }));
    expect(within(await screen.findByRole('dialog', { name: 'New partner' })).queryByLabelText('Brand')).toBeNull();
  });
});

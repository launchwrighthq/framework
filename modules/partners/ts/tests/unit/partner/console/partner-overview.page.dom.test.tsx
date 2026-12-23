/** @jsxImportSource react */
// The partner console Overview in jsdom: the default board, one part of `/overview` per widget,
// the bot filter, the add drawer, removal with Undo, resize, drag, reset, the saved layout and the
// payment totals.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, type ConsoleCall, mountPartner } from '../../../support/console.tsx';
import { PAYMENT_KEYS, withoutKeys } from '../../../support/console/hidden-figures.mts';
import { ALL_LEAVES, makeOverview, makeSettlements } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ROSTER = { rows: [], leaves: ALL_LEAVES, held: ['members.read'] };
const ANSWERS: Answers = {
  'GET /overview': makeOverview(),
  'GET /overview/bots': { rows: [{ id: '0190f0f0-0000-7000-8000-0000000000b1', name: 'Night bot' }] },
  'GET /settlements': makeSettlements(),
  'GET /links': { rows: [], live: 0, max: 100, missingParams: 0, currency: 'USD' },
  'PUT /preferences/partner.dashboard': { key: 'partner.dashboard', value: null },
};

const owner = (answers: Answers = {}): ConsoleCall[] => mountPartner('/', ALL_LEAVES, { ...ANSWERS, ...answers }, { features: ['payments'] });
const saved = (calls: ConsoleCall[]) => calls.filter((c) => c.method === 'PUT' && c.path === '/preferences/partner.dashboard').map((c) => (c.body as { value: { items: Array<{ id: string; size: number }> } | null }).value);
const widgetTitles = (): Array<string | null> => [...document.querySelectorAll('.lw-partners-cell .lw-console-widget-head h3')].map((h) => h.textContent);
const DEFAULT_TITLES = ['Payouts', 'Overview', 'Conversion', 'Conversions per UTC day', 'Users per UTC day', 'Payments', 'Geo', 'By link'];

describe('Overview page', () => {
  it('draws the eight widgets of the default layout in order', async () => {
    owner();
    await screen.findByRole('region', { name: 'By link' });
    expect(widgetTitles()).toEqual(DEFAULT_TITLES);
    expect(await screen.findByText('Revenue share 25%')).toBeTruthy();
    expect(await screen.findByText('$712.30')).toBeTruthy();
  });

  it('draws no payment tile, column or widget for an answer without the payment figures', async () => {
    const leaves = ALL_LEAVES.filter((l) => l !== 'payments.read');
    mountPartner('/', leaves, { ...ANSWERS, 'GET /overview': withoutKeys(makeOverview(), PAYMENT_KEYS) }, { features: ['payments'] });
    const byLink = await screen.findByRole('region', { name: 'By link' });
    await within(byLink).findByText('Default');
    expect(widgetTitles()).not.toContain('Payments');
    const board = document.body.textContent ?? '';
    for (const word of ['Net revenue', 'Paying', 'Paid first', '$0.00', 'NaN', 'undefined']) expect(board).not.toContain(word);
  });

  it('reads one part of the overview per widget over 30 days', async () => {
    const calls = owner();
    await screen.findByRole('region', { name: 'By link' });
    await waitFor(() => expect(new Set(calls.filter((c) => c.path === '/overview').map((c) => c.query.section))).toEqual(new Set(['tiles', 'funnels', 'daily', 'active', 'payments', 'geo', 'links'])));
    expect(calls.filter((c) => c.path === '/overview').every((c) => c.query.range === '30d')).toBe(true);
  });

  it('narrows every widget to the bot of the bot filter', async () => {
    const calls = owner();
    const filter = await screen.findByRole('combobox', { name: 'Bot' });
    await within(filter).findByRole('option', { name: 'Night bot' });
    fireEvent.change(filter, { target: { value: '0190f0f0-0000-7000-8000-0000000000b1' } });
    await waitFor(() => expect(calls.some((c) => c.path === '/overview' && c.query.bot === '0190f0f0-0000-7000-8000-0000000000b1' && c.query.section === 'geo')).toBe(true));
  });

  it('adds a widget from the drawer after a search', async () => {
    const calls = owner();
    fireEvent.click(await screen.findByRole('button', { name: 'Add widget' }));
    const drawer = await screen.findByRole('dialog', { name: 'Add widget' });
    fireEvent.change(within(drawer).getByLabelText('Search widgets'), { target: { value: 'payment' } });
    expect(within(drawer).queryByText('Geo')).toBeNull();
    expect(within(drawer).getByRole('button', { name: 'Add Payments' }).textContent).toBe('On the board');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Add Payment totals' }));
    await waitFor(() => expect(saved(calls).at(-1)?.items.map((i) => i.id)).toContain('partner.payment-totals'));
  });

  it('removes a widget and puts it back in place with Undo', async () => {
    const calls = owner();
    fireEvent.click(await screen.findByRole('button', { name: 'Geo: menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide' }));
    expect((await screen.findByText('Geo is removed.')).textContent).toBe('Geo is removed.');
    expect(screen.queryByRole('region', { name: 'Geo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('region', { name: 'Geo' });
    expect(saved(calls).at(-1)?.items.map((i) => i.id).indexOf('partner.geo')).toBe(6);
  });

  it('resizes a widget with its corner button in edit mode', async () => {
    const calls = owner();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit layout' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resize Geo: 2 of 4 columns' }));
    await waitFor(() => expect(saved(calls).at(-1)?.items.find((i) => i.id === 'partner.geo')?.size).toBe(3));
  });

  it('moves a dragged widget onto the place of another', async () => {
    const calls = owner();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit layout' }));
    const target = await screen.findByRole('region', { name: 'Payouts' });
    const dataTransfer = { types: ['application/x-lw-widget'], getData: () => 'partner.geo' };
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    await waitFor(() => expect(saved(calls).at(-1)?.items[0]?.id).toBe('partner.geo'));
  });

  it('resets the board to the default layout', async () => {
    const calls = owner();
    fireEvent.click(await screen.findByRole('button', { name: 'Reset to default layout' }));
    await waitFor(() => expect(saved(calls)).toEqual([null]));
  });

  it('draws the saved layout with the saved range of each widget', async () => {
    const calls = owner({ 'GET /preferences/partner.dashboard': { key: 'partner.dashboard', value: { items: [{ key: 'partner.geo', id: 'partner.geo', size: 4, range: '7d' }] } } });
    await screen.findByRole('region', { name: 'Geo' });
    expect(screen.queryByRole('region', { name: 'Payouts' })).toBeNull();
    await waitFor(() => expect(calls.some((c) => c.path === '/overview' && c.query.section === 'geo' && c.query.range === '7d')).toBe(true));
  });

  it('draws the payment totals with the refunded sum of the range', async () => {
    const tiles = { payments: 14, payingUsers: 9, renewals: 3, amountMinor: 184000, refundedMinor: 12500, currency: 'USD' };
    owner({
      'GET /preferences/partner.dashboard': { key: 'partner.dashboard', value: { items: [{ key: 'partner.payment-totals', id: 'partner.payment-totals', size: 4 }] } },
      'GET /payments': { tiles, rows: [], total: 0 },
    });
    const group = await screen.findByRole('group', { name: 'Payment totals' });
    expect(within(group).getByRole('region', { name: 'Net revenue' }).textContent).toContain('$1,840.00');
    expect(within(group).getByRole('region', { name: 'Refunded' }).textContent).toContain('$125.00');
    expect(within(group).getByRole('region', { name: 'Renewals' }).textContent).toContain('3');
    expect(within(group).getByRole('region', { name: 'Paying users' }).textContent).toContain('9');
  });

  it('leaves out the payment widgets while the payments switch is off', async () => {
    mountPartner('/', ALL_LEAVES, ANSWERS, { features: [] });
    await screen.findByRole('region', { name: 'By link' });
    expect(widgetTitles()).toEqual(DEFAULT_TITLES.filter((t) => t !== 'Payments'));
  });

  it('lands a member without overview.read on the Members page', async () => {
    const calls = mountPartner('/', ['members.read', 'members.write'], { 'GET /members': ROSTER });
    expect(await screen.findByRole('table', { name: 'Members' })).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.path === '/members')).toBe(true));
  });

  it('shows the Log in as banner with the partner and the operator', async () => {
    mountPartner('/', ALL_LEAVES, ANSWERS, { loginAs: { org: 'Mila Reads', operator: 'Anna Kowalska' } });
    expect(await screen.findByText(/You are in the console of Mila Reads as/)).toBeTruthy();
    expect(screen.getByText(/Anna Kowalska/)).toBeTruthy();
  });
});

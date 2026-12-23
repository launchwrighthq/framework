/** @jsxImportSource react */
// The Settlements page of the partner console in jsdom: the tiles, the wallet, the earnings, the
// requests with the explorer link, the confirm dialog of a request, the reason it is off, and the
// empty panel before the payout terms.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { ALL_LEAVES, makeLine, makeSettlements } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const QUOTE = { amountMinor: 213015, currency: 'USD', rail: 'usdt-trc20', railLabel: 'USDT, TRC-20', address: 'TQ5kF8vJr3xWq9Lm2Rz9wXaPb7Nc4Hd6Ue', minimumMinor: 5000 };
const ANSWERS: Answers = {
  'GET /settlements': makeSettlements(),
  'GET /settlements/quote': QUOTE,
  'POST /settlements': makeLine({ id: 'payout-2', state: 'pending', amountMinor: 213015, txHash: null, explorerUrl: null, decidedAt: null }),
};

describe('Settlements page', () => {
  it('reads the earnings over the custom range of the URL and shows it on the control', async () => {
    const range = '2026-12-01T00:00:00.000Z/2026-12-15T00:00:00.000Z';
    const calls = mountPartner(`/settlements?${new URLSearchParams({ earnings: range })}`, ALL_LEAVES, ANSWERS);
    expect(await screen.findByRole('button', { name: /^Earnings range:.*Dec 14, 2026/ })).toBeTruthy();
    expect(calls.filter((c) => c.path === '/settlements').map((c) => c.query.earnings)).toEqual([range]);
  });

  it('shows the terms, the balances, the wallet and the earnings', async () => {
    mountPartner('/settlements', ALL_LEAVES, ANSWERS);
    const tiles = await screen.findByRole('group', { name: 'Balances' });
    expect(within(tiles).getByText('Revenue share 25%')).toBeTruthy();
    expect(within(tiles).getByText('$2,130.15')).toBeTruthy();
    expect(within(tiles).getByText('Pending $1,164.25')).toBeTruthy();
    expect(screen.getByText('TQ5kF8vJr3xWq9Lm2Rz9wXaPb7Nc4Hd6Ue')).toBeTruthy();
    const earnings = screen.getByRole('table', { name: 'Earnings' });
    expect(cells(earnings.querySelector('tbody tr'))).toEqual(['Dec 7 to Dec 13', '38', '0', '$296.40', '$0.00', '$296.40', '$296.40', '$0.00']);
  });

  it('names what the share counts from and the payments that wait for a rate', async () => {
    mountPartner('/settlements', ALL_LEAVES, { ...ANSWERS, 'GET /settlements': makeSettlements({ shareBases: { net: 30, price: 8 }, waiting: { payments: 3, currencies: ['EUR', 'XTR'] } }) });
    expect(await screen.findByText('3 payments wait for an exchange rate (EUR, XTR). The earnings appear when the rate is known.')).toBeTruthy();
    expect(screen.getByText('The share counts from the amount after the payment fee (30), or from the price when the payment names no fee (8).')).toBeTruthy();
  });

  it('shows no waiting line when every payment has a rate', async () => {
    mountPartner('/settlements', ALL_LEAVES, ANSWERS);
    expect(await screen.findByText('The share counts from the price of each payment.')).toBeTruthy();
    expect(screen.queryByText(/exchange rate/)).toBeNull();
  });

  it('shows the empty panel with the wallet icon while the manager has set no payout terms', async () => {
    mountPartner('/settlements', ALL_LEAVES, { ...ANSWERS, 'GET /settlements': makeSettlements({ visible: false }) });
    const empty = (await screen.findByText('No payouts yet')).closest('.lw-empty-state') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="wallet"]')).not.toBeNull();
    expect(within(empty).getByText('Your manager has not set payout terms.')).toBeTruthy();
  });

  it('links a paid request to the explorer of its network', async () => {
    mountPartner('/settlements', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Payout requests' });
    const link = await within(grid).findByRole('link', { name: '8e1f00…00c2a0' });
    expect(link.getAttribute('href')).toBe(makeLine().explorerUrl);
  });

  it('requests the quoted balance after the confirm dialog', async () => {
    const calls = mountPartner('/settlements', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'Request' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request payout' });
    expect(await within(dialog).findByText('$2,130.15')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Request payout' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === '/settlements')?.body).toEqual({ expectedMinor: 213015 }));
  });

  it('turns Request off with the reason while a request is open', async () => {
    const open = makeLine({ state: 'pending', amountMinor: 120000, txHash: null, explorerUrl: null, decidedAt: null });
    mountPartner('/settlements', ALL_LEAVES, { ...ANSWERS, 'GET /settlements': makeSettlements({ canRequest: false, open }) });
    const button = await screen.findByRole('button', { name: 'Request' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    const tip = document.getElementById(button.parentElement?.getAttribute('aria-describedby') ?? '');
    expect(tip?.textContent).toBe('A request of $1,200.00 is open. Your manager usually decides within 48 hours.');
  });

  it('gives a member without settlements.write no Request button', async () => {
    mountPartner('/settlements', ['settlements.read'], ANSWERS);
    await screen.findByRole('group', { name: 'Balances' });
    expect(screen.queryByRole('button', { name: 'Request' })).toBeNull();
  });
});

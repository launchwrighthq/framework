/** @jsxImportSource react */
// The Terms tab of one partner in jsdom: the fields of each payout model, the goal prices of CPA,
// the save with a reason, the wallet under `partners.settlement`, the fact kinds, the campaigns
// switch and the offers switch with its caps.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountOperator } from '../../../support/console.tsx';
import { GOALS, makePartnerView } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const TERMS = { model: 'share', shareBp: 2500, cpaRule: 'each', payoutDays: 14, cpaHoldDays: 0, minRequestMinor: 5000, currency: 'USD', goalPrices: { '1': 150 }, rail: 'usdt-trc20', address: 'TQ5kF8vJr3xWq9Lm2Rz9wXaPb7Nc4Hd6Ue' };
const KINDS = [
  { name: 'user.registered', label: 'Registered' },
  { name: 'user.paid', label: 'Paid' },
];
const CARD = {
  terms: TERMS,
  versions: [],
  rails: [
    { name: 'manual', label: 'Manual', asset: null },
    { name: 'usdt-trc20', label: 'USDT, TRC-20', asset: 'USDT' },
  ],
  factKinds: { kinds: KINDS, allowed: null },
  switches: { campaigns: true, broadcasts: false },
  broadcastsPerDay: null,
  offers: { on: true, lifetime: 500, perDay: null, given: { lifetime: 120, lastDay: 7 } },
};
const ANSWERS: Answers = {
  'GET /partners/mila-reads': makePartnerView(),
  'GET /partners/mila-reads/terms': CARD,
  'GET /partners/mila-reads/goals': GOALS,
  'PUT /partners/mila-reads/terms': CARD,
  'PUT /partners/mila-reads/wallet': CARD,
  'PUT /partners/mila-reads/fact-kinds': { ...CARD, factKinds: { kinds: KINDS, allowed: ['user.registered'] } },
};

describe('Terms tab', () => {
  it('shows the revenue share fields of a share partner', async () => {
    mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write'], ANSWERS);
    const card = await screen.findByRole('region', { name: 'Payouts' });
    expect((within(card).getByLabelText('Revenue share, %') as HTMLInputElement).value).toBe('25');
    expect((within(card).getByLabelText('Minimum to request, USD') as HTMLInputElement).value).toBe('50.00');
    expect(within(card).queryByRole('table', { name: 'Goal prices' })).toBeNull();
  });

  it('saves CPA terms with the goal prices in minor units and the reason', async () => {
    const calls = mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write'], ANSWERS);
    const card = await screen.findByRole('region', { name: 'Payouts' });
    fireEvent.click(within(card).getByRole('button', { name: 'CPA' }));
    const prices = await within(card).findByRole('table', { name: 'Goal prices' });
    fireEvent.change(within(prices).getByLabelText('Price of goal 2'), { target: { value: '6' } });
    fireEvent.change(within(card).getByLabelText('Reason for the change'), { target: { value: 'Moved to CPA' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT' && c.path === '/partners/mila-reads/terms')?.body).toEqual({
        model: 'cpa',
        cpaHoldDays: 0,
        cpaRule: 'each',
        goalPrices: { '1': 150, '2': 600 },
        minRequestMinor: 5000,
        reason: 'Moved to CPA',
      }),
    );
    expect(calls.some((c) => c.path === '/partners/mila-reads/wallet')).toBe(false);
  });

  it('writes a new wallet only with partners.settlement', async () => {
    const calls = mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write', 'partners.settlement'], ANSWERS);
    const card = await screen.findByRole('region', { name: 'Payouts' });
    fireEvent.change(within(card).getByLabelText('Address'), { target: { value: 'TNewAddress111111111111111111111111' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/partners/mila-reads/wallet')?.body).toEqual({ rail: 'usdt-trc20', address: 'TNewAddress111111111111111111111111' }));
  });

  it('locks the wallet for an operator without partners.settlement', async () => {
    mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write'], ANSWERS);
    const card = await screen.findByRole('region', { name: 'Payouts' });
    expect((within(card).getByLabelText('Address') as HTMLInputElement).disabled).toBe(true);
  });

  it('limits the fact kinds of the partner to the chosen kinds', async () => {
    const calls = mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write'], ANSWERS);
    const card = await screen.findByRole('region', { name: 'Fact kinds' });
    fireEvent.click(within(card).getByRole('button', { name: 'Chosen kinds' }));
    fireEvent.click(within(card).getByLabelText('Paid'));
    fireEvent.click(within(card).getByRole('button', { name: 'Save kinds' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/partners/mila-reads/fact-kinds')?.body).toEqual({ kinds: ['user.registered'] }));
  });

  it('saves the doors and the chosen templates of the landing access', async () => {
    const landing = { doors: ['web', 'pwa', 'telegram'], templates: null, choices: { doors: ['web', 'pwa', 'telegram'], templates: [{ name: 'generic', label: 'Generic' }, { name: 'quiz', label: 'Quiz' }] } };
    const calls = mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write'], { ...ANSWERS, 'GET /partners/mila-reads/terms': { ...CARD, landing } });
    const card = await screen.findByRole('region', { name: 'Landing access' });
    fireEvent.click(within(card).getByLabelText('Installed app'));
    fireEvent.click(within(card).getByRole('button', { name: 'Chosen templates' }));
    fireEvent.click(within(card).getByLabelText('Quiz'));
    fireEvent.click(within(card).getByRole('button', { name: 'Save access' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/partners/mila-reads/terms')?.body).toEqual({ landingDoors: ['web', 'telegram'], landingTemplates: ['generic'] }));
  });

  it('turns the campaigns switch off from the Spend card', async () => {
    const calls = mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write'], ANSWERS);
    const card = await screen.findByRole('region', { name: 'Spend' });
    const toggle = within(card).getByRole('switch', { name: 'Campaigns and spend' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/partners/mila-reads/terms')?.body).toEqual({ campaigns: false }));
  });

  it('shows the offer caps with the offers given and saves a blank cap as no cap', async () => {
    const calls = mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write'], ANSWERS);
    const card = await screen.findByRole('region', { name: 'Offers' });
    expect(card.textContent).toContain('120 given in all, 7 in the last 24 hours.');
    const lifetime = within(card).getByLabelText('Most offers in all') as HTMLInputElement;
    expect(lifetime.value).toBe('500');
    fireEvent.change(lifetime, { target: { value: '' } });
    fireEvent.change(within(card).getByLabelText('Most offers in 24 hours'), { target: { value: '25' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save the caps' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/partners/mila-reads/terms')?.body).toEqual({ offersMax: null, offersPerDay: 25 }));
  });

  it('turns the offers off from the Offers card', async () => {
    const calls = mountOperator('/partners/mila-reads/terms', ['partners.read', 'partners.write'], ANSWERS);
    const card = await screen.findByRole('region', { name: 'Offers' });
    fireEvent.click(within(card).getByRole('switch', { name: 'Offers' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/partners/mila-reads/terms')?.body).toEqual({ offers: false }));
  });
});

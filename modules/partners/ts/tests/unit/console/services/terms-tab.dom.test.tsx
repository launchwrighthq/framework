/** @jsxImportSource react */
// The Terms tab of one partner in jsdom: the fields of each payout model, the goal prices of CPA,
// the save with a reason, the sums that cannot be read, the wallet card under
// `partners.settlement`, the fact kinds, the campaigns switch and the offers switch with its caps.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountOperator } from '../../../support/console.tsx';
import { CONDITIONS, GOALS, makePartnerView } from '../../../support/console/partner-pages.mts';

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
  'GET /partners/mila-reads/goals/conditions': CONDITIONS,
  'PUT /partners/mila-reads/terms': CARD,
  'PUT /partners/mila-reads/wallet': CARD,
  'PUT /partners/mila-reads/fact-kinds': { ...CARD, factKinds: { kinds: KINDS, allowed: ['user.registered'] } },
};

const WRITER = ['partners.read', 'partners.write'];
const openTab = (leaves: string[], answers: Answers = ANSWERS) => mountOperator('/partners/mila-reads/terms', leaves, answers);
const cardNamed = (name: string) => screen.findByRole('region', { name });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const saveOf = (card: HTMLElement, name: string) => within(card).getByRole('button', { name }) as HTMLButtonElement;
const errorOf = (input: HTMLElement) => document.getElementById(input.getAttribute('aria-describedby')?.split(' ').at(-1) ?? '')?.textContent;

/** The Payouts card on the CPA model, with its price grid. */
async function cpaCard(answers?: Answers) {
  const calls = openTab(WRITER, answers);
  const card = await cardNamed('Payouts');
  fireEvent.click(within(card).getByRole('button', { name: 'CPA' }));
  return { calls, card, prices: await within(card).findByRole('table', { name: 'Goal prices' }) };
}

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
    fireEvent.click(within(card).getByRole('button', { name: 'Save terms' }));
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

  it.each(['$6,00.0', '1,000.00', '1,000', '6.005', '-6', 'six'])('refuses the goal price %s under its field and turns Save off', async (text) => {
    const { calls, card, prices } = await cpaCard();
    const field = within(prices).getByLabelText('Price of goal 2');
    type(field, text);
    expect([field.getAttribute('aria-invalid'), errorOf(field)]).toEqual(['true', 'Write the price as 6.00.']);
    expect(card.textContent).toContain('Goal 2: write the price as 6.00. Nothing is saved.');
    expect(saveOf(card, 'Save terms').disabled).toBe(true);
    type(field, '6,50');
    expect(field.getAttribute('aria-invalid')).toBeNull();
    fireEvent.click(saveOf(card, 'Save terms'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ goalPrices: { '1': 150, '2': 650 } }));
  });

  it('takes an empty goal price as no price', async () => {
    const { calls, card, prices } = await cpaCard();
    type(within(prices).getByLabelText('Price of goal 1'), '');
    fireEvent.click(saveOf(card, 'Save terms'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ goalPrices: {} }));
  });

  it('says for each goal whether the partner may change it', async () => {
    const { prices } = await cpaCard({ ...ANSWERS, 'GET /partners/mila-reads/goals': { ...GOALS, rows: GOALS.rows.map((g) => ({ ...g, met: 0, locked: false })) } });
    const may = () => within(prices).getAllByRole('row').slice(1).map((r) => r.querySelector('td:last-child')?.textContent);
    expect(may()).toEqual(['No, it has a price', 'Yes']);
    type(within(prices).getByLabelText('Price of goal 2'), '6');
    expect(may()).toEqual(['No, it has a price', 'No, it has a price']);
  });

  it('keeps Save off while the goals of a CPA partner are not read', async () => {
    openTab(WRITER, Object.fromEntries(Object.entries(ANSWERS).filter(([key]) => key !== 'GET /partners/mila-reads/goals')));
    const card = await cardNamed('Payouts');
    fireEvent.click(within(card).getByRole('button', { name: 'CPA' }));
    expect(saveOf(card, 'Save terms').disabled).toBe(true);
  });

  it.each([
    ['Revenue share, %', '', 'Write a share from 0 to 100, such as 25.'],
    ['Revenue share, %', '120', 'Write a share from 0 to 100, such as 25.'],
    ['Payout period, days', '3', 'Write a whole number of days from 7 to 365.'],
    ['Minimum to request, USD', '$50', 'Write the sum as 6.00.'],
  ])('refuses %s with the text "%s" and turns Save off', async (label, text, error) => {
    const calls = openTab(WRITER);
    const card = await cardNamed('Payouts');
    const field = within(card).getByLabelText(label);
    type(field, text);
    expect(errorOf(field)).toBe(error);
    fireEvent.click(saveOf(card, 'Save terms'));
    expect([saveOf(card, 'Save terms').disabled, calls.some((c) => c.method === 'PUT')]).toEqual([true, false]);
  });

  it('saves the wallet alone for an operator with partners.settlement and without partners.write', async () => {
    const calls = openTab(['partners.read', 'partners.settlement']);
    const card = await cardNamed('Payout wallet');
    type(within(card).getByLabelText('Address'), 'TNewAddress111111111111111111111111');
    fireEvent.click(saveOf(card, 'Save wallet'));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT').map((c) => [c.path, c.body])).toEqual([['/partners/mila-reads/wallet', { rail: 'usdt-trc20', address: 'TNewAddress111111111111111111111111' }]]));
    const payouts = await cardNamed('Payouts');
    expect((within(payouts).getByLabelText('Revenue share, %') as HTMLInputElement).disabled).toBe(true);
    expect(within(payouts).queryByRole('button', { name: 'Save terms' })).toBeNull();
  });

  it('clears the wallet with the network and refuses an address with no network', async () => {
    const calls = openTab(['partners.read', 'partners.settlement']);
    const card = await cardNamed('Payout wallet');
    type(within(card).getByLabelText('Network'), '');
    const address = within(card).getByLabelText('Address') as HTMLInputElement;
    expect(address.value).toBe('');
    type(address, 'TNewAddress111111111111111111111111');
    expect(saveOf(card, 'Save wallet').disabled).toBe(true);
    type(address, '');
    fireEvent.click(saveOf(card, 'Save wallet'));
    await waitFor(() => expect(calls.find((c) => c.path === '/partners/mila-reads/wallet')?.body).toEqual({ rail: null, address: null }));
  });

  it('locks the wallet for an operator without partners.settlement', async () => {
    openTab(WRITER);
    const card = await cardNamed('Payout wallet');
    expect((within(card).getByLabelText('Address') as HTMLInputElement).disabled).toBe(true);
    expect(within(card).queryByRole('button', { name: 'Save wallet' })).toBeNull();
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

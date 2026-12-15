/** @jsxImportSource react */
// The Landings card of the operator Terms tab, and the Domains and Landings tabs of one partner,
// in jsdom: the builder switch, the generations per day, the note when no model is bound, and the
// partner pages through the twin routes of the partner.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountOperator } from '../../../support/console.tsx';
import { BUILDER_ON, CARDS, DOMAINS } from '../../../support/console/landing-pages.mts';
import { GOALS, makePartnerView } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const TERMS = { model: 'off', shareBp: 0, cpaRule: 'each', payoutDays: 30, cpaHoldDays: 0, minRequestMinor: null, currency: 'USD', goalPrices: {}, rail: null, address: null };
const BASE = '/partners/mila-reads';
const ANSWERS: Answers = {
  [`GET ${BASE}`]: makePartnerView(),
  [`GET ${BASE}/terms`]: { terms: TERMS, versions: [], rails: [], factKinds: { kinds: [], allowed: null }, switches: { campaigns: true }, offers: { on: true, lifetime: null, perDay: null, given: { lifetime: 0, lastDay: 0 } } },
  [`GET ${BASE}/goals`]: GOALS,
  [`GET ${BASE}/landing-terms`]: { builder: false, generationsPerDay: null, model: true },
  [`PUT ${BASE}/landing-terms`]: { builder: true, generationsPerDay: 8, model: true },
  [`GET ${BASE}/domains`]: DOMAINS,
  [`GET ${BASE}/landings`]: { rows: CARDS, max: 500, canBuild: false },
  [`GET ${BASE}/landings/builder`]: BUILDER_ON,
};
const WRITER = ['partners.read', 'partners.write'];

describe('LandingsCard', () => {
  it('turns the landing builder of the partner on', async () => {
    const calls = mountOperator(`${BASE}/terms`, WRITER, ANSWERS);
    const card = await screen.findByRole('region', { name: 'Landings' });
    fireEvent.click(within(card).getByRole('switch', { name: 'Landing builder' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === `${BASE}/landing-terms`)?.body).toEqual({ builder: true }));
  });

  it('saves the generations per day, and empty as the default of the project', async () => {
    const calls = mountOperator(`${BASE}/terms`, WRITER, ANSWERS);
    const card = await screen.findByRole('region', { name: 'Landings' });
    fireEvent.change(within(card).getByLabelText('Generations per day'), { target: { value: '8' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === `${BASE}/landing-terms`)?.body).toEqual({ generationsPerDay: 8 }));
  });

  it('says the builder needs a model when none is bound', async () => {
    mountOperator(`${BASE}/terms`, WRITER, { ...ANSWERS, [`GET ${BASE}/landing-terms`]: { builder: true, generationsPerDay: null, model: false } });
    const card = await screen.findByRole('region', { name: 'Landings' });
    expect(within(card).getByText('The builder needs the llm module. Until a model is set, partners pick from the gallery.')).toBeTruthy();
  });

  it('shows the Domains tab of the partner through its twin route', async () => {
    const calls = mountOperator(`${BASE}/domains`, WRITER, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Domains' });
    expect(await within(grid).findByText('go.milareads.com')).toBeTruthy();
    expect(calls.some((c) => c.path === `${BASE}/domains`)).toBe(true);
  });

  it('shows the landings gallery of the partner under its Links tab', async () => {
    mountOperator(`${BASE}/links?view=landings`, WRITER, ANSWERS);
    const gallery = await screen.findByRole('list', { name: 'Landings' });
    expect(await within(gallery).findByRole('button', { name: 'Open Midnight Files' })).toBeTruthy();
  });
});

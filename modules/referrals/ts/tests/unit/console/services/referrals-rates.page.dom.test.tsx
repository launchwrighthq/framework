/** @jsxImportSource react */
// The Rates tab of the Referrals page in jsdom: the depth and the rates in force, the history of
// changes, and the rate editor with its reason. Rates are basis points on the wire, percents on screen.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { RateChangeView, RatesView } from '../../../../src/console/index.mts';
import { cells, mountReferrals } from '../../../support/console.tsx';

afterEach(() => cleanup());

const RATES: RatesView = { depth: 2, rates: [1000, 250], source: 'history', fromAt: '2026-12-01T00:00:00.000Z' };
const CHANGE: RateChangeView = { id: '0190f0f0-0000-7000-8000-0000000000d1', rates: [1000, 250], fromAt: '2026-12-01T00:00:00.000Z', actorId: 'u-ops', reason: 'December push', createdAt: '2026-12-01T00:00:00.000Z' };

const answers = { 'GET /referrals/rates': RATES, 'GET /referrals/rates/history': { rows: [CHANGE], total: 1 }, 'PUT /referrals/rates': { ...CHANGE, id: '0190f0f0-0000-7000-8000-0000000000d2' } };

describe('Referral rates page', () => {
  it('shows the rate of each level of the configured depth as a percent', async () => {
    mountReferrals('/referrals/rates', ['referrals.read'], answers);
    const table = await screen.findByRole('table', { name: 'Rates in force' });
    expect([...table.querySelectorAll('tbody tr')].map(cells)).toEqual([
      ['1', '10.00 %'],
      ['2', '2.50 %'],
    ]);
    expect(screen.getByText(/The network pays 2 levels\. The depth comes from referrals\.network\.depth in config\./)).toBeTruthy();
  });

  it('lists each rate change with its rates, operator and reason', async () => {
    mountReferrals('/referrals/rates', ['referrals.read'], answers);
    const grid = await screen.findByRole('table', { name: 'Rate changes' });
    const row = (await within(grid).findByText(CHANGE.reason as string)).closest('tr');
    expect(cells(row).slice(1)).toEqual(['10.00 % / 2.50 %', 'u-ops', 'December push']);
  });

  it('gives a reader no rate editor', async () => {
    mountReferrals('/referrals/rates', ['referrals.read'], answers);
    await screen.findByRole('table', { name: 'Rates in force' });
    expect(screen.queryByRole('button', { name: 'Save rates' })).toBeNull();
  });

  it('saves the typed percents as basis points with the reason', async () => {
    const calls = mountReferrals('/referrals/rates', ['referrals.read', 'referrals.write'], answers);
    const save = (await screen.findByRole('button', { name: 'Save rates' })) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Level 1 (%)'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Level 2 (%)'), { target: { value: '2.75' } });
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'holiday rates' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([{ rates: [1500, 275], reason: 'holiday rates' }]));
  });

  it('keeps save off while a level holds a text that is not a percent', async () => {
    mountReferrals('/referrals/rates', ['referrals.read', 'referrals.write'], answers);
    const save = (await screen.findByRole('button', { name: 'Save rates' })) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'typo' } });
    fireEvent.change(screen.getByLabelText('Level 2 (%)'), { target: { value: '101' } });
    expect(save.disabled).toBe(true);
    expect(screen.getByText('Give a percent from 0 to 100 with at most two decimals.')).toBeTruthy();
  });
});

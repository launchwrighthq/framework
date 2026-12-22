/** @jsxImportSource react */
// The Payments page of the partner console in jsdom: the tiles with the refunded sum, the payment
// label of the product, and the payments switch that mounts the page.
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, mountPartner, shownCells } from '../../../support/console.tsx';
import { ALL_LEAVES, makeLink, USER_ID } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const PAYMENT = { paymentId: 'pay-1', paidAt: '2026-12-13T09:12:00.000Z', userId: USER_ID, name: 'Dan Kim', linkId: makeLink().id, linkCode: 1, label: 'Plus month', driver: 'stripe', amountMinor: 999, currency: 'USD', daysAfterJoin: 1 };
const ANSWERS: Answers = {
  'GET /payments': { tiles: { payments: 236, payingUsers: 143, renewals: 61, amountMinor: 1924960, refundedMinor: 12500, currency: 'USD' }, rows: [PAYMENT], total: 1 },
  'GET /links': { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' },
};

describe('Payments page', () => {
  it('shows the tiles and each payment with the label of the product', async () => {
    mountPartner('/payments', ALL_LEAVES, ANSWERS, { features: ['payments'] });
    const grid = await screen.findByRole('table', { name: 'Payments' });
    const row = (await within(grid).findByText('Plus month')).closest('tr');
    expect(shownCells(row)).toEqual(['Dec 13, 2026, 9:12:00 AM UTC', 'Dan Kim', 'YouTube description', 'Plus month', 'stripe', '$9.99', '1']);
    expect(within(screen.getByRole('group', { name: 'Payment tiles' })).getByText('$19,249.60')).toBeTruthy();
  });

  it('shows the refunded sum of the range in its own tile', async () => {
    mountPartner('/payments', ALL_LEAVES, ANSWERS, { features: ['payments'] });
    const tiles = await screen.findByRole('group', { name: 'Payment tiles' });
    expect(within(within(tiles).getByRole('region', { name: 'Refunded' })).getByText('$125.00')).toBeTruthy();
  });

  it('mounts no Payments page while the payments switch is off', async () => {
    mountPartner('/payments', ALL_LEAVES, ANSWERS, { features: [] });
    expect(await screen.findByText('This page does not exist, or you cannot open it.')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Payments' })).toBeNull();
  });
});

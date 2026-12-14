/** @jsxImportSource react */
// The partner requests page of the operator console in jsdom: the open queue, the sheet of a payout
// request with its review, Approve with the transaction hash, and Reject with a reason.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { waiting } from '../../../../src/console/services/requests.page.tsx';
import { type Answers, cells, mountOperator } from '../../../support/console.tsx';

afterEach(() => cleanup());

const ID = '0190f0f0-0000-7000-8000-00000000d001';
const ROW = {
  id: ID,
  kind: 'partners.payout',
  label: 'Payout',
  state: 'pending',
  partner: { id: 'p-1', slug: 'mila-reads', name: 'Mila Reads' },
  payload: { partnerId: 'p-1', payoutId: 'payout-1' },
  requestedBy: '0190f0f0-0000-7000-8000-00000000e001',
  reviewedBy: null,
  reason: null,
  lastError: null,
  createdAt: '2026-12-13T08:00:00.000Z',
  decidedAt: null,
};
const DETAIL = { ...ROW, detail: { payout: { amountMinor: 213015, currency: 'USD', rail: 'usdt-trc20', address: 'TQ5kF8vJr3xWq9Lm2Rz9wXaPb7Nc4Hd6Ue', requestedAt: ROW.createdAt, txHash: null, note: null, reason: null }, balanceMinor: 0 } };
const ANSWERS: Answers = {
  'GET /partner-requests': { rows: [ROW], total: 1 },
  [`GET /partner-requests/${ID}`]: DETAIL,
  [`POST /partner-requests/${ID}/approve`]: { ...DETAIL, state: 'approved' },
  [`POST /partner-requests/${ID}/reject`]: { ...DETAIL, state: 'rejected', reason: 'Wrong network' },
};
const LEAVES = ['approvals.read', 'approvals.review', 'partners.settlement'];

describe('Partner requests page', () => {
  it('lists the open requests first with their partner and state', async () => {
    const calls = mountOperator('/partner-requests', LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Partner requests' });
    const row = (await within(grid).findByText('Mila Reads')).closest('tr');
    expect(cells(row)[0]).toBe('Payout');
    expect(cells(row).at(-1)).toBe('Open');
    expect(screen.getByText('Open: 1')).toBeTruthy();
    expect(calls.find((c) => c.path === '/partner-requests')?.query.state).toBe('pending');
  });

  it('approves a payout with its transaction hash and note', async () => {
    const calls = mountOperator('/partner-requests', LEAVES, ANSWERS);
    fireEvent.click(await screen.findByText('Mila Reads'));
    const sheet = await screen.findByRole('dialog', { name: 'Payout' });
    expect(await within(sheet).findByText('$2,130.15')).toBeTruthy();
    fireEvent.change(within(sheet).getByLabelText('Transaction hash (optional)'), { target: { value: 'abc123' } });
    fireEvent.change(within(sheet).getByLabelText('Note to the partner (optional)'), { target: { value: 'Thanks' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/partner-requests/${ID}/approve`)?.body).toEqual({ txHash: 'abc123', note: 'Thanks' }));
  });

  it('rejects a payout with the reason that the operator types', async () => {
    const calls = mountOperator('/partner-requests', LEAVES, ANSWERS);
    fireEvent.click(await screen.findByText('Mila Reads'));
    const sheet = await screen.findByRole('dialog', { name: 'Payout' });
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Reject…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject the request' });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Wrong network' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path === `/partner-requests/${ID}/reject`)?.body).toEqual({ reason: 'Wrong network' }));
  });
});

describe('waiting', () => {
  it('counts hours under two days and days after', () => {
    const at = Date.parse('2026-12-13T08:00:00.000Z');
    expect([waiting('2026-12-13T06:00:00.000Z', at), waiting('2026-12-10T08:00:00.000Z', at)]).toEqual(['2 h', '3 d']);
  });
});

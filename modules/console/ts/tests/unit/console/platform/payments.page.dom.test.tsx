// The payments page `/payments`: the count per state, the amounts in money of their currency, and the
// refund of the row menu with its reason.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Payments from '../../../../src/console/platform/payments.page.tsx';
import { formatMinor } from '../../../../src/console/platform/payment-figures.mts';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const PAID = { id: 'p-1', orderId: 'o-1', driver: 'card', state: 'succeeded', amount: '1999', refunded: '0', currency: 'USD', createdAt: '2026-12-01T09:00:00.000Z' };
const TOTALS: Record<string, number> = { succeeded: 12, pending: 2, failed: 1, refunded: 3 };

function mount() {
  const api = fakeApi([
    (c) => {
      if (c.method !== 'GET' || c.path !== '/payments') return undefined;
      const state = c.search.get('state');
      return { body: { rows: [PAID], total: state === null ? 1 : (TOTALS[state] ?? 0) } };
    },
    (c) => (c.method === 'POST' && c.path === `/payments/${PAID.id}/refund` ? { body: { ...PAID, state: 'refunded', refunded: PAID.amount } } : undefined),
    preferenceRoutes,
  ]);
  render(
    <WithConsole me={meOf(['payments.read', 'payments.refund'], { modules: ['payments'] })} client={api.client} history={createMemoryHistory('/payments')}>
      <Payments />
    </WithConsole>,
  );
  return api;
}

describe('Payments page', () => {
  it('counts the payments of each state in the stat strip', async () => {
    mount();
    const strip = await screen.findByRole('group', { name: 'Payments' });
    await waitFor(() => expect(within(strip).getByText(String(TOTALS.succeeded))).toBeTruthy());
    expect(within(strip).getByText(String(TOTALS.refunded))).toBeTruthy();
  });

  it('refunds a paid payment with the reason of the confirm', async () => {
    const api = mount();
    const table = await screen.findByRole('table', { name: 'Payments' });
    const row = (await within(table).findByText(formatMinor(Number(PAID.amount), PAID.currency))).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(within(row).getByRole('menuitem', { name: 'Refund' }));
    const ask = await screen.findByRole('alertdialog');
    fireEvent.change(within(ask).getByLabelText('Reason'), { target: { value: 'Asked by the buyer' } });
    fireEvent.click(within(ask).getByRole('button', { name: 'Refund' }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ requestId: `rest:${PAID.id}`, reason: 'Asked by the buyer' }));
  });
});

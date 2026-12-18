import type { ReactNode } from 'react';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { CellLines, type PillTone, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';
import { StatStrip } from '../../react/services/charts.tsx';
import { useListTotals } from '../shared/list-totals.mts';
import { formatMinor } from './payment-figures.mts';

export const meta = consolePage({
  path: '/orders',
  permission: 'payments.read',
  scope: 'platform',
  nav: { group: 'overview', parent: 'payments', label: 'console.nav.orders', icon: 'receipt', order: 20 },
});

// A local copy of the wire type `OrderView` of `@launchwrighthq/payments/console`.
interface OrderRow {
  id: string;
  subjectType: string;
  subjectId: string;
  title: string;
  state: string;
  driver: string;
  /** Minor units of `currency`, as a decimal text. */
  amount: string;
  currency: string;
  createdAt: string;
}

const ORDER_STATES = ['pending', 'paid', 'expired', 'canceled', 'refunded'] as const;
const ORDER_TONE: Readonly<Record<string, PillTone>> = { pending: 'warning', paid: 'success', expired: 'neutral', canceled: 'neutral', refunded: 'info' };
const FIGURES = ['pending', 'paid', 'refunded'] as const;

/** The orders of the tenant by state (`GET /v1/console/payments/orders` of `payments`). */
export default function Orders(): ReactNode {
  const totals = useListTotals('/payments/orders', 'state', FIGURES, 60_000);
  return (
    <>
      <StatStrip
        label="Orders by state"
        loading={totals.data === undefined && totals.error === null}
        cells={FIGURES.map((s) => ({ key: s, label: s[0]?.toUpperCase() + s.slice(1), value: new Intl.NumberFormat('en-US').format(totals.data?.[s] ?? 0) }))}
      />
      <EndpointGrid<OrderRow>
        id="payments-orders"
        label="Orders"
        module="payments"
        path="/payments/orders"
        rowKey={(r) => r.id}
        filters={[{ key: 'state', label: 'State', type: 'select', options: [{ value: '', label: 'Any state' }, ...ORDER_STATES.map((v) => ({ value: v, label: v }))] }]}
        columns={[
          { key: 'createdAt', label: 'Time', render: (r) => <TimeCell at={r.createdAt} /> },
          { key: 'title', label: 'Order', grow: true, render: (r) => <CellLines lines={[r.title, `${r.subjectType} ${r.subjectId}`]} /> },
          { key: 'amount', label: 'Amount', render: (r) => formatMinor(Number(r.amount), r.currency) },
          { key: 'driver', label: 'Provider', render: (r) => <code>{r.driver}</code> },
          { key: 'state', label: 'State', render: (r) => <StatePill tone={ORDER_TONE[r.state] ?? 'neutral'}>{r.state}</StatePill> },
        ]}
      />
    </>
  );
}

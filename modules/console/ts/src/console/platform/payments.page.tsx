import { Badge, Button, Input, Tabs } from '@launchwrighthq/ui/react';
import { type ReactNode, useRef, useState } from 'react';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/payments',
  permission: 'payments.read',
  scope: 'platform',
  nav: { group: 'commerce', label: 'console.nav.payments', icon: 'card', order: 10 },
});

// Local copies of the wire types of `@launchwrighthq/payments/console` (`PaymentView`, `OrderView`,
// `EntitlementView`): the console package does not depend on `payments`.
interface PaymentRow {
  id: string;
  orderId: string;
  driver: string;
  state: string;
  amount: string;
  currency: string;
  refunded: string;
  createdAt: string;
}

interface OrderRow {
  id: string;
  subjectType: string;
  subjectId: string;
  title: string;
  state: string;
  driver: string;
  amount: string;
  currency: string;
  createdAt: string;
}

interface EntitlementRow {
  id: string;
  subjectType: string;
  subjectId: string;
  feature: string;
  source: string;
  validUntil: string | null;
  active: boolean;
}

const REFUNDABLE = new Set(['succeeded', 'partially_refunded']);
const PAYMENT_STATES = ['created', 'pending', 'confirming', 'succeeded', 'failed', 'expired', 'partially_refunded', 'refunded', 'disputed'];
const ORDER_STATES = ['pending', 'paid', 'expired', 'canceled', 'refunded'];
const options = (values: string[]) => values.map((v) => ({ value: v, label: v }));

function PaymentsGrid(): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const reason = useRef('');
  const [version, setVersion] = useState(0);
  const refund = useWrite((id: string, why: string) => client.post(`/payments/${id}/refund`, why ? { reason: why } : {}), {
    onDone: () => setVersion((v) => v + 1),
    refusals: {
      'payments.refund.state': 'Only a paid payment can be refunded.',
      'payments.capability': 'The driver of this payment has no refunds.',
    },
  });
  const ask = async (p: PaymentRow) => {
    reason.current = '';
    const ok = await confirm({
      title: `Refund ${p.amount} ${p.currency}?`,
      body: <Input label="Reason" onChange={(e) => (reason.current = e.target.value)} />,
      confirmLabel: 'Refund',
      danger: true,
    });
    if (ok) await refund.run(p.id, reason.current.trim());
  };
  return (
    <EndpointGrid<PaymentRow>
      key={version}
      id="payments"
      label="Payments"
      module="payments"
      path="/payments"
      rowKey={(r) => r.id}
      filters={[
        { key: 'state', label: 'State', type: 'select', options: options(PAYMENT_STATES) },
        { key: 'driver', label: 'Driver', type: 'text' },
      ]}
      columns={[
        { key: 'createdAt', label: 'Time', kind: 'datetime' },
        { key: 'driver', label: 'Driver' },
        { key: 'amount', label: 'Amount', render: (r) => `${r.amount} ${r.currency}` },
        { key: 'refunded', label: 'Refunded', render: (r) => (r.refunded === '0' ? '' : `${r.refunded} ${r.currency}`) },
        { key: 'state', label: 'State' },
        {
          key: 'actions',
          label: '',
          render: (r) =>
            can('payments.refund') && REFUNDABLE.has(r.state) ? (
              <Button variant="danger" size="sm" disabled={refund.busy} onClick={() => void ask(r)}>
                Refund
              </Button>
            ) : null,
        },
      ]}
    />
  );
}

/** The payments, orders and entitlements of the tenant. `payments.refund` adds the refund action. */
export default function Payments(): ReactNode {
  return (
    <Tabs
      label="Payments"
      items={[
        { id: 'payments', label: 'Payments', content: () => <PaymentsGrid /> },
        {
          id: 'orders',
          label: 'Orders',
          content: () => (
            <EndpointGrid<OrderRow>
              id="payments-orders"
              label="Orders"
              module="payments"
              path="/payments/orders"
              rowKey={(r) => r.id}
              filters={[{ key: 'state', label: 'State', type: 'select', options: options(ORDER_STATES) }]}
              columns={[
                { key: 'createdAt', label: 'Time', kind: 'datetime' },
                { key: 'subjectId', label: 'Buyer', render: (r) => `${r.subjectType} ${r.subjectId}` },
                { key: 'title', label: 'Title' },
                { key: 'amount', label: 'Amount', render: (r) => `${r.amount} ${r.currency}` },
                { key: 'driver', label: 'Driver' },
                { key: 'state', label: 'State' },
              ]}
            />
          ),
        },
        {
          id: 'entitlements',
          label: 'Entitlements',
          content: () => (
            <EndpointGrid<EntitlementRow>
              id="payments-entitlements"
              label="Entitlements"
              module="payments"
              path="/payments/entitlements"
              rowKey={(r) => r.id}
              filters={[
                { key: 'userId', label: 'User', type: 'text' },
                { key: 'feature', label: 'Feature', type: 'text' },
              ]}
              columns={[
                { key: 'subjectId', label: 'Holder', render: (r) => `${r.subjectType} ${r.subjectId}` },
                { key: 'feature', label: 'Feature' },
                { key: 'source', label: 'Source' },
                { key: 'validUntil', label: 'Until', render: (r) => r.validUntil ?? 'no end' },
                { key: 'active', label: 'State', render: (r) => (r.active ? <Badge tone="success">active</Badge> : <Badge tone="error">ended</Badge>) },
              ]}
            />
          ),
        },
      ]}
    />
  );
}

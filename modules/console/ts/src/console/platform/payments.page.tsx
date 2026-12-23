import { Card, Input, useNow } from '@launchwrighthq/ui/react';
import { type ReactNode, useRef, useState } from 'react';
import { BarList } from '../../react/services/bar-list.tsx';
import { StatStrip, type StatStripCell } from '../../react/services/chart-stat-strip.tsx';
import { ConsoleApiError } from '../../react/services/client.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { type PillTone, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { useListTotals } from '../shared/list-totals.mts';
import { covers, formatMinor, netBy, type PaymentFigureRow, windows } from './payment-figures.mts';

export { paymentsFacts as meta } from './page-facts.mts';

// A local copy of the wire type `PaymentView` of `@launchwrighthq/payments/console`: the console
// package does not depend on `payments`.
interface PaymentRow extends PaymentFigureRow {
  id: string;
  orderId: string;
}

const REFUNDABLE = new Set(['succeeded', 'partially_refunded']);
const REFUND_PENDING = 'A refund is awaiting confirmation.';
const REFUND_FAILED = 'The refund failed. You can request a new refund.';
const PAYMENT_STATES = ['created', 'pending', 'confirming', 'succeeded', 'failed', 'expired', 'partially_refunded', 'refunded', 'disputed'];
export const PAYMENT_TONE: Readonly<Record<string, PillTone>> = {
  created: 'neutral',
  pending: 'warning',
  confirming: 'warning',
  succeeded: 'success',
  failed: 'error',
  expired: 'neutral',
  partially_refunded: 'info',
  refunded: 'info',
  disputed: 'error',
};
/** The newest payments that the revenue figures read, the page size limit of the list. */
const FIGURE_ROWS = 200;
const WINDOW_DAYS = 30;
const COUNTED = ['succeeded', 'pending', 'failed', 'refunded'] as const;
const COUNT_LABEL: Record<(typeof COUNTED)[number], string> = { succeeded: 'Paid', pending: 'Pending', failed: 'Failed', refunded: 'Refunded' };

const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);
const money = formatMinor;

/** The net revenue of the last 30 days with the change, the count per state, and the revenue per driver. */
function PaymentFigures(): ReactNode {
  const { client } = useConsole();
  const now = useNow({ tickMs: 0 });
  const recent = usePoll((signal) => client.get<{ rows: PaymentRow[]; total: number }>('/payments', { page: 1, pageSize: FIGURE_ROWS }, signal), 60_000);
  const totals = useListTotals('/payments', 'state', COUNTED, 60_000);
  const rows = recent.data?.rows ?? [];
  const page = { rows, total: recent.data?.total ?? 0 };
  const span = windows(now, WINDOW_DAYS);
  const current = covers(page, span.current) ? netBy(rows, span.current, (r) => r.currency) : null;
  const prior = covers(page, span.prior) ? netBy(rows, span.prior, (r) => r.currency) : null;
  const main = current?.[0];
  const priorMain = main === undefined ? undefined : (prior?.find((p) => p.key === main.key)?.value ?? (prior === null ? undefined : 0));
  const others = (current ?? []).slice(1).map((c) => money(c.value, c.key));
  const revenue: StatStripCell = {
    key: 'revenue',
    label: 'Net revenue, 30 days',
    value: main === undefined ? (current === null ? '-' : '0') : money(main.value, main.key),
    hint: current === null ? `More than ${count(FIGURE_ROWS)} payments: see the list` : others.length > 0 ? `and ${others.join(', ')}` : 'Paid less refunds',
    ...(main !== undefined && priorMain !== undefined ? { delta: { current: main.value, prior: priorMain } } : {}),
    loading: recent.data === undefined && recent.error === null,
  };
  const byDriver = current === null || main === undefined ? [] : netBy(rows.filter((r) => r.currency === main.key), span.current, (r) => r.driver);
  const sum = byDriver.reduce((n, d) => n + d.value, 0);
  return (
    <>
      <StatStrip
        label="Payments"
        cells={[
          revenue,
          ...COUNTED.map((state) => ({ key: state, label: COUNT_LABEL[state], value: count(totals.data?.[state] ?? 0), loading: totals.data === undefined && totals.error === null })),
        ]}
      />
      {main === undefined ? null : (
        <Card title="Net revenue by provider" description={`Last 30 days, ${main.key}`}>
          <BarList
            label="Net revenue by provider"
            rows={byDriver.map((d) => ({ key: d.key, label: d.key, value: d.value, share: sum === 0 ? null : d.value / sum }))}
            formatValue={(v) => money(v, main.key)}
          />
        </Card>
      )}
    </>
  );
}

/** The payments of the tenant under their figures. `payments.refund` adds the refund action. */
export default function Payments(): ReactNode {
  const { client, can, t } = useConsole();
  const confirm = useConfirm();
  const reason = useRef('');
  const attempts = useRef(new Map<string, { requestId: string; reason?: string }>());
  const [version, setVersion] = useState(0);
  const refund = useWrite(async (id: string, why: string) => {
    const request = attempts.current.get(id) ?? { requestId: `rest:${globalThis.crypto.randomUUID()}`, ...(why ? { reason: why } : {}) };
    attempts.current.set(id, request);
    try {
      const result = await client.post<{ status: 'pending' | 'succeeded' }>(`/payments/${id}/refund`, request);
      if (result.status === 'succeeded') attempts.current.delete(id);
      return result;
    } catch (error) {
      if (error instanceof ConsoleApiError && ['payments.refund.rejected', 'payment-relay.operation_failed', 'payment-relay.write_pending'].includes(error.code)) {
        attempts.current.delete(id);
      }
      throw error;
    }
  }, {
    done: (result) => result.status === 'pending' ? REFUND_PENDING : t('console.write.done'),
    onDone: () => setVersion((v) => v + 1),
    refusals: {
      'payments.refund.state': 'Only a paid payment can be refunded.',
      'payments.refund.conflict': 'The earlier refund has different terms. Check its status.',
      'payments.refund.rejected': REFUND_FAILED,
      'payment-relay.operation_failed': REFUND_FAILED,
      'payments.write.pending': REFUND_PENDING,
      'payment-relay.write_pending': REFUND_PENDING,
      'payments.capability': 'The driver of this payment has no refunds.',
    },
  });
  const actions = (p: PaymentRow): RowAction[] =>
    can('payments.refund') && REFUNDABLE.has(p.state)
      ? [
          {
            id: 'refund',
            label: 'Refund',
            danger: true,
            run: async () => {
              const prior = attempts.current.get(p.id);
              reason.current = prior?.reason ?? '';
              const ok = await confirm({
                title: `Refund ${money(Number(p.amount) - Number(p.refunded), p.currency)}?`,
                body: <Input label="Reason" defaultValue={reason.current} readOnly={!!prior} maxLength={500} onChange={(e) => (reason.current = e.target.value)} />,
                confirmLabel: 'Refund',
                danger: true,
              });
              if (ok) await refund.run(p.id, reason.current.trim());
            },
          },
        ]
      : [];
  return (
    <>
      <PaymentFigures />
      <EndpointGrid<PaymentRow>
        key={version}
        id="payments"
        label="Payments"
        module="payments"
        path="/payments"
        rowKey={(r) => r.id}
        rowActions={actions}
        filters={[
          { key: 'state', label: 'State', type: 'select', options: PAYMENT_STATES.map((v) => ({ value: v, label: v.replace('_', ' ') })) },
          { key: 'driver', label: 'Driver', type: 'text' },
        ]}
        columns={[
          { key: 'createdAt', label: 'Time', render: (r) => <TimeCell at={r.createdAt} /> },
          { key: 'driver', label: 'Provider', render: (r) => <code>{r.driver}</code> },
          { key: 'amount', label: 'Amount', render: (r) => money(Number(r.amount), r.currency) },
          { key: 'refunded', label: 'Refunded', render: (r) => (Number(r.refunded) === 0 ? '-' : money(Number(r.refunded), r.currency)) },
          { key: 'state', label: 'State', render: (r) => <StatePill tone={PAYMENT_TONE[r.state] ?? 'neutral'}>{r.state.replace('_', ' ')}</StatePill> },
          { key: 'orderId', label: 'Order', hidden: true, kind: 'copy' },
        ]}
      />
    </>
  );
}

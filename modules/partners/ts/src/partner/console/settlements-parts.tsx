/** @jsxImportSource react */
// The parts of the Settlements page: the terms in one line, the earnings table and the grid of
// payout requests with the explorer link of each paid one.
import { DataGrid } from '@launchwrighthq/console/react';
import { Alert, StatusBadge, type StatusTone } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { PayoutLineView, SettlementsView } from '../../http/settlements.mts';
import { count, dayTime, money, shortDay } from './figures.tsx';

/** The terms in words: `Revenue share 25%`, `CPA, first goal only` or `No payouts`. */
export function termsLine(t: Pick<SettlementsView['terms'], 'model' | 'shareBp' | 'cpaRule'>): string {
  if (t.model === 'share') return `Revenue share ${t.shareBp / 100}%`;
  if (t.model === 'cpa') return t.cpaRule === 'first' ? 'CPA, first goal only' : t.cpaRule === 'highest' ? 'CPA, highest goal' : 'CPA, each goal';
  return 'No payouts';
}

/** What the shares count from, in one sentence. */
export function shareBaseLine({ net, price }: NonNullable<SettlementsView['shareBases']>): string {
  if (net > 0 && price > 0) return `The share counts from the amount after the payment fee (${net}), or from the price when the payment names no fee (${price}).`;
  if (net > 0) return 'The share counts from the amount after the payment fee.';
  if (price > 0) return 'The share counts from the price of each payment.';
  return 'The share counts from the amount after the payment fee, or from the price when the payment names no fee.';
}

/** The payments that wait for an exchange rate, or nothing. */
export function WaitingPayments({ waiting }: { waiting: SettlementsView['waiting'] }): ReactNode {
  if (waiting === undefined || waiting.payments === 0) return null;
  const what = waiting.payments === 1 ? '1 payment waits' : `${count(waiting.payments)} payments wait`;
  return (
    <Alert tone="info">
      {what} for an exchange rate ({waiting.currencies.join(', ')}). The earnings appear when the rate is known.
    </Alert>
  );
}

const STATE: Record<PayoutLineView['state'], { label: string; tone: StatusTone }> = {
  pending: { label: 'Pending', tone: 'warning' },
  paid: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'error' },
};

/** The first 6 and the last 6 characters of an address or a hash. */
export const shortText = (text: string): string => (text.length <= 15 ? text : `${text.slice(0, 6)}…${text.slice(-6)}`);

export function PayoutState({ state }: { state: PayoutLineView['state'] }): ReactNode {
  return <StatusBadge tone={STATE[state].tone}>{STATE[state].label}</StatusBadge>;
}

function Transaction({ line }: { line: PayoutLineView }): ReactNode {
  if (line.txHash === null) return '-';
  if (line.explorerUrl === null) return <span title={line.txHash}>{shortText(line.txHash)}</span>;
  return (
    <a href={line.explorerUrl} target="_blank" rel="noopener noreferrer" title={line.txHash}>
      {shortText(line.txHash)}
    </a>
  );
}

export function RequestsGrid({ rows }: { rows: readonly PayoutLineView[] }): ReactNode {
  return (
    <DataGrid<PayoutLineView>
      id="partner-payout-requests"
      label="Payout requests"
      rows={rows}
      rowKey={(r) => r.id}
      emptyText="No payout requests yet."
      columns={[
        { key: 'requestedAt', label: 'Requested', render: (r) => dayTime(r.requestedAt) },
        { key: 'amountMinor', label: 'Amount', render: (r) => money(r.amountMinor, r.currency) },
        { key: 'railLabel', label: 'Network' },
        { key: 'address', label: 'Address', render: (r) => <span title={r.address}>{shortText(r.address)}</span> },
        { key: 'state', label: 'Status', render: (r) => <PayoutState state={r.state} /> },
        { key: 'decidedAt', label: 'Decided', render: (r) => (r.decidedAt === null ? '-' : shortDay(r.decidedAt)) },
        { key: 'txHash', label: 'Transaction', render: (r) => <Transaction line={r} /> },
        { key: 'note', label: 'Note', grow: true, render: (r) => r.note ?? r.reason ?? '-' },
      ]}
    />
  );
}

type EarningsRow = SettlementsView['earnings']['rows'][number];

const DAY_MS = 86_400_000;

/** The period of a row: a day, or the first and the last day of a week or a month. */
function periodOf(start: string, group: SettlementsView['earnings']['group']): string {
  if (group === 'day') return shortDay(start);
  const from = new Date(`${start}T00:00:00Z`);
  const end = group === 'week' ? new Date(from.getTime() + 6 * DAY_MS) : new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
  return `${shortDay(from.toISOString())} to ${shortDay(end.toISOString())}`;
}

/** The earnings by period. `paid` false leaves out the count of payments, which the answer does not hold. */
export function EarningsTable({ earnings, currency, paid }: { earnings: SettlementsView['earnings']; currency: string; paid: boolean }): ReactNode {
  const cash = (n: number) => money(n, currency);
  return (
    <DataGrid<EarningsRow>
      id="partner-earnings"
      label="Earnings"
      plain
      rows={earnings.rows}
      rowKey={(r) => r.start}
      emptyText="No earnings in this range."
      columns={[
        { key: 'start', label: 'Period', grow: true, render: (r) => periodOf(r.start, earnings.group) },
        ...(paid ? [{ key: 'payments', label: 'Payments', kind: 'number' as const }] : []),
        { key: 'goals', label: 'Goals met', kind: 'number' },
        { key: 'earnedMinor', label: 'Earned', render: (r) => cash(r.earnedMinor) },
        { key: 'refundsMinor', label: 'Refunds', render: (r) => cash(r.refundsMinor) },
        { key: 'netMinor', label: 'Net', render: (r) => cash(r.netMinor) },
        { key: 'pendingMinor', label: 'Pending', render: (r) => cash(r.pendingMinor) },
        { key: 'availableMinor', label: 'Available', render: (r) => cash(r.availableMinor) },
      ]}
    />
  );
}

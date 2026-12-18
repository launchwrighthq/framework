import type { ReactNode } from 'react';
import { StatStrip } from '../../react/services/charts.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { DataGrid, type GridQuery } from '../../react/services/data-grid.tsx';
import { type Poll, usePoll } from '../../react/services/data.mts';
import { gridQuery } from '../../react/services/endpoint-grid.tsx';
import { type PillTone, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';
import { ActorCell } from './actor-cell.tsx';
import { useListTotals } from './list-totals.mts';
import { canReadPeople, type Person, withPeople } from './people.mts';

export const meta = consolePage({
  path: '/notifications',
  permission: 'notify.read',
  nav: { group: 'engage', parent: 'notifications', label: 'console.nav.notifications', icon: 'bell', order: 10 },
});

// Local copies of `DeliveryView` and `DefinitionView` of `@launchwrighthq/notify/console`: the
// console package does not list `@launchwrighthq/notify`.
interface DeliveryRow {
  id: string;
  type: string;
  userId: string;
  channel: string;
  state: 'pending' | 'sent' | 'failed';
  attempts: number;
  lastError: string | null;
  availableAt: string;
  sentAt: string | null;
  createdAt: string;
}

interface Definition {
  type: string;
  channels: Array<{ channel: string }>;
}

/** A local copy of `TypeRatesView` of `@launchwrighthq/notify/console`. */
interface TypeRates {
  type: string;
  sent: number;
  opened: number;
  converted: number;
  openRate: number | null;
  conversionRate: number | null;
}

const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);
const percent = (part: number, whole: number): string => (whole === 0 ? '-' : new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(part / whole));

/** The 30-day sums of the rates over every type, and the deliveries that wait or failed. */
function NotificationFigures({ rates }: { rates: Poll<TypeRates[]> }): ReactNode {
  const states = useListTotals('/notifications/deliveries', 'state', ['pending', 'failed'], 30_000);
  const rows = rates.data ?? [];
  const sent = rows.reduce((n, r) => n + r.sent, 0);
  const opened = rows.reduce((n, r) => n + r.opened, 0);
  const converted = rows.reduce((n, r) => n + r.converted, 0);
  const ratesOut = rates.data === undefined && rates.error === null;
  const statesOut = states.data === undefined && states.error === null;
  return (
    <StatStrip
      label="Notifications, last 30 days"
      cells={[
        { key: 'sent', label: 'Sent', value: count(sent), hint: 'Last 30 days', loading: ratesOut },
        { key: 'opened', label: 'Opened', value: percent(opened, sent), hint: `${count(opened)} opened`, loading: ratesOut },
        { key: 'converted', label: 'Converted', value: percent(converted, sent), hint: `${count(converted)} converted`, loading: ratesOut },
        { key: 'pending', label: 'Waiting', value: count(states.data?.pending ?? 0), loading: statesOut },
        { key: 'failed', label: 'Failed', value: count(states.data?.failed ?? 0), loading: statesOut },
      ]}
    />
  );
}

/** The open and conversion rates per type of the last 30 days (`GET /v1/console/notifications/rates`). */
function Rates({ rates }: { rates: Poll<TypeRates[]> }): ReactNode {
  return (
    <DataGrid<TypeRates>
      id="notification-rates"
      label="Open and conversion rates per type, last 30 days"
      plain
      rows={rates.data}
      error={rates.error}
      onRetry={rates.refresh}
      rowKey={(r) => r.type}
      emptyText="No notification was sent in the last 30 days."
      columns={[
        { key: 'type', label: 'Type', grow: true },
        { key: 'sent', label: 'Sent', kind: 'number' },
        { key: 'opened', label: 'Opened', kind: 'number' },
        { key: 'openRate', label: 'Open rate', kind: 'percent' },
        { key: 'converted', label: 'Converted', kind: 'number' },
        { key: 'conversionRate', label: 'Conversion rate', kind: 'percent' },
      ]}
    />
  );
}

const STATE_TONE: Record<DeliveryRow['state'], PillTone> = { pending: 'warning', sent: 'success', failed: 'error' };

/** The figures, the rates per type and the delivery log of the tenant (`GET /v1/console/notifications/deliveries` of `notify`). */
export default function Notifications(): ReactNode {
  const { client, can, me } = useConsole();
  const rates = usePoll((signal) => client.get<TypeRates[]>('/notifications/rates', undefined, signal), 60_000);
  const defs = usePoll((signal) => client.get<Definition[]>('/notifications/definitions', undefined, signal), null);
  const types = (defs.data ?? []).map((d) => d.type);
  const channels = [...new Set((defs.data ?? []).flatMap((d) => d.channels.map((c) => c.channel)))].sort();
  const people = canReadPeople(me.modules, can);
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const page = await client.get<{ rows: DeliveryRow[]; total: number }>('/notifications/deliveries', gridQuery(q), signal);
    return { rows: await withPeople(client, page.rows, (r) => r.userId, { read: people, signal }), total: page.total };
  };
  return (
    <>
      <NotificationFigures rates={rates} />
      <Rates rates={rates} />
      <DataGrid<DeliveryRow & { person: Person | null }>
        id="notifications"
        label="Notification deliveries"
        source={source}
        rowKey={(r) => r.id}
        refreshMs={30_000}
        filters={[
          {
            key: 'state',
            label: 'State',
            type: 'chips',
            options: [
              { value: '', label: 'All' },
              { value: 'pending', label: 'Waiting' },
              { value: 'sent', label: 'Sent' },
              { value: 'failed', label: 'Failed' },
            ],
          },
          { key: 'type', label: 'Type', type: 'select', options: [{ value: '', label: 'Any type' }, ...types.map((v) => ({ value: v, label: v }))] },
          { key: 'channel', label: 'Channel', type: 'select', options: [{ value: '', label: 'Any channel' }, ...channels.map((v) => ({ value: v, label: v }))] },
          { key: 'userId', label: 'User', type: 'text' },
        ]}
        columns={[
          { key: 'type', label: 'Type', render: (r) => <code>{r.type}</code> },
          { key: 'channel', label: 'Channel' },
          { key: 'userId', label: 'User', minWidth: 200, render: (r) => <ActorCell id={r.userId} person={r.person} /> },
          { key: 'state', label: 'State', render: (r) => <StatePill tone={STATE_TONE[r.state]}>{r.state}</StatePill> },
          { key: 'attempts', label: 'Attempts', kind: 'number' },
          { key: 'lastError', label: 'Last error' },
          { key: 'createdAt', label: 'Created', render: (r) => <TimeCell at={r.createdAt} /> },
        ]}
      />
    </>
  );
}

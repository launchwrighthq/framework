import type { ReactNode } from 'react';
import { StatStrip, type StatStripCell } from '../../react/services/charts.tsx';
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

/** A local copy of `NotificationFiguresView` of `@launchwrighthq/notify/console`. */
interface PeriodFigures {
  sent: number;
  opened: number;
  converted: number;
  failed: number;
}
interface Figures {
  days: number;
  current: PeriodFigures;
  prior: PeriodFigures;
}

const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);
const percent = (part: number, whole: number): string => (whole === 0 ? '-' : new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(part / whole));

type Delta = Pick<StatStripCell, 'delta'>;

/** The change of a count against the prior period. */
const countDelta = (f: Figures | undefined, key: keyof PeriodFigures, inverse = false): Delta => (f === undefined ? {} : { delta: { current: f.current[key], prior: f.prior[key], inverse } });

/** The change of a share of the sent rows, in percentage points. None when either period sent nothing. */
const shareDelta = (f: Figures | undefined, key: 'opened' | 'converted'): Delta =>
  f === undefined || f.current.sent === 0 || f.prior.sent === 0 ? {} : { delta: { current: f.current[key] / f.current.sent, prior: f.prior[key] / f.prior.sent, points: true } };

/** The counts of the last 30 days against the 30 days before, and the deliveries that wait now. */
function NotificationFigures(): ReactNode {
  const { client } = useConsole();
  const figures = usePoll((signal) => client.get<Figures>('/notifications/figures', undefined, signal), 60_000);
  // Waiting is a count of now: a delivery waits until it is sent or fails, so it has no prior period.
  const states = useListTotals('/notifications/deliveries', 'state', ['pending'], 30_000);
  const f = figures.data;
  const period = f?.current ?? { sent: 0, opened: 0, converted: 0, failed: 0 };
  const out = figures.data === undefined && figures.error === null;
  return (
    <StatStrip
      label="Notifications, last 30 days"
      cells={[
        { key: 'sent', label: 'Sent', value: count(period.sent), hint: 'Last 30 days', ...countDelta(f, 'sent'), loading: out },
        { key: 'opened', label: 'Opened', value: percent(period.opened, period.sent), hint: `${count(period.opened)} opened`, ...shareDelta(f, 'opened'), loading: out },
        { key: 'converted', label: 'Converted', value: percent(period.converted, period.sent), hint: `${count(period.converted)} converted`, ...shareDelta(f, 'converted'), loading: out },
        { key: 'pending', label: 'Waiting', value: count(states.data?.pending ?? 0), hint: 'Now', loading: states.data === undefined && states.error === null },
        { key: 'failed', label: 'Failed', value: count(period.failed), hint: 'Last 30 days', ...countDelta(f, 'failed', true), loading: out },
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
      <NotificationFigures />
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

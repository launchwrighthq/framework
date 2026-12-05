import { Badge, type BadgeTone } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/notifications',
  permission: 'notify.read',
  nav: { group: 'operations', label: 'console.nav.notifications', icon: 'bell', order: 40 },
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

const percent = (rate: number | null): string => (rate === null ? '-' : `${Math.round(rate * 1000) / 10}%`);

/** The open and conversion rates per type of the last 30 days (`GET /v1/console/notifications/rates`). */
function Rates(): ReactNode {
  const { client } = useConsole();
  const rates = usePoll((signal) => client.get<TypeRates[]>('/notifications/rates', undefined, signal), 60_000);
  if (!rates.data || rates.data.length === 0) return null;
  return (
    <table className="lw-console-rates" aria-label="Open and conversion rates per type, last 30 days">
      <thead>
        <tr>
          <th scope="col">Type</th>
          <th scope="col">Sent</th>
          <th scope="col">Opened</th>
          <th scope="col">Open rate</th>
          <th scope="col">Converted</th>
          <th scope="col">Conversion rate</th>
        </tr>
      </thead>
      <tbody>
        {rates.data.map((r) => (
          <tr key={r.type}>
            <th scope="row">{r.type}</th>
            <td>{r.sent}</td>
            <td>{r.opened}</td>
            <td>{percent(r.openRate)}</td>
            <td>{r.converted}</td>
            <td>{percent(r.conversionRate)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const STATE_TONE: Record<DeliveryRow['state'], BadgeTone> = { pending: 'warning', sent: 'success', failed: 'error' };

/** The delivery log of the tenant. The `notify` module adds `GET /v1/console/notifications/deliveries`. */
export default function Notifications(): ReactNode {
  const { client } = useConsole();
  const defs = usePoll((signal) => client.get<Definition[]>('/notifications/definitions', undefined, signal), null);
  const types = (defs.data ?? []).map((d) => d.type);
  const channels = [...new Set((defs.data ?? []).flatMap((d) => d.channels.map((c) => c.channel)))].sort();
  return (
    <>
      <Rates />
      <EndpointGrid<DeliveryRow>
      id="notifications"
      label="Notification deliveries"
      module="notify"
      path="/notifications/deliveries"
      rowKey={(r) => r.id}
      refreshMs={30_000}
      filters={[
        {
          key: 'state',
          label: 'State',
          type: 'select',
          options: [
            { value: '', label: 'Any state' },
            { value: 'pending', label: 'Pending' },
            { value: 'sent', label: 'Sent' },
            { value: 'failed', label: 'Failed' },
          ],
        },
        { key: 'type', label: 'Type', type: 'select', options: [{ value: '', label: 'Any type' }, ...types.map((v) => ({ value: v, label: v }))] },
        { key: 'channel', label: 'Channel', type: 'select', options: [{ value: '', label: 'Any channel' }, ...channels.map((v) => ({ value: v, label: v }))] },
        { key: 'userId', label: 'User', type: 'text' },
      ]}
      columns={[
        { key: 'type', label: 'Type' },
        { key: 'channel', label: 'Channel' },
        { key: 'userId', label: 'User' },
        { key: 'state', label: 'State', render: (r) => <Badge tone={STATE_TONE[r.state]}>{r.state}</Badge> },
        { key: 'attempts', label: 'Attempts' },
        { key: 'lastError', label: 'Last error' },
        { key: 'createdAt', label: 'Created', kind: 'datetime' },
      ]}
      />
    </>
  );
}

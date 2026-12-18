/** @jsxImportSource react */
// The Deliveries tab of the Integrations page: each postback and pixel delivery with its outcome,
// the filters range, event, integration, outcome and a search over the user id and the click id,
// the banner of a queue that a 429 paused, and the delivery drawer.
import { consolePage, DataGrid, type GridQuery, shortId, StatePill, TimeCell, useConsole } from '@launchwrighthq/console/react';
import { Alert } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { DeliveryDrawer } from './delivery-drawer.tsx';
import { count, dayTime, partnerRange } from './figures.tsx';
import { IdCell, RANGE_FILTER, useLinks } from './grid-filters.tsx';
import { type DeliveryRow, OutcomeBadge, outcomeLabel, useIntegrationKinds, useIntegrations } from './integrations-data.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { factLabel } from './user-drawer.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/integrations/deliveries',
  permission: 'integrations.read',
  kinds: ['partner'],
  title: 'Integrations',
  nav: partnerNav('integrations', { label: 'Deliveries', index: 1 }),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OUTCOMES = ['delivered', 'retrying', 'failed', 'closed'] as const;

interface DeliveryPage {
  rows: DeliveryRow[];
  total: number;
  pausedUntil: string | null;
  pauseReason: string | null;
}

/** The query of the grid state: the range, the filters and the search as a user id or a click id. */
function deliveryQuery(q: GridQuery): Record<string, string | number> {
  const text = q.filters.q?.trim() ?? '';
  return {
    range: partnerRange(q.filters.range),
    page: q.page,
    pageSize: q.pageSize,
    ...(q.filters.kind ? { kinds: q.filters.kind } : {}),
    ...(q.filters.integration ? { integrationId: q.filters.integration } : {}),
    ...(q.filters.outcome ? { outcome: q.filters.outcome } : {}),
    ...(text === '' ? {} : UUID.test(text) ? { userId: text } : { clickId: text }),
  };
}

function PostbackCell({ d }: { d: DeliveryRow }): ReactNode {
  return (
    <span className="lw-partners-stack">
      <span>{d.integrationName}</span>
      {d.postbackHost !== null ? <small>{d.postbackHost}</small> : null}
    </span>
  );
}

/** The Deliveries panel, for the partner console and the Integrations tab of the operator. */
export function DeliveriesPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const kinds = useIntegrationKinds();
  const links = useLinks();
  const integrations = useIntegrations();
  const [pause, setPause] = useState<{ until: string; reason: string | null } | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const names = new Map(links.map((l) => [l.id, `${l.name} (c${l.code})`]));
  const linkName = (id: string | null): string => (id === null ? '-' : (names.get(id) ?? '-'));
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const page = await client.get<DeliveryPage>(scope.path('/deliveries'), deliveryQuery(q), signal);
    setPause(page.pausedUntil === null ? null : { until: page.pausedUntil, reason: page.pauseReason });
    setTotal(page.total);
    return page;
  };
  return (
    <>
      <PanelHead level={level} title="Deliveries" status={total !== null ? <StatePill tone="neutral">{`${count(total)} in range`}</StatePill> : null} />
      {pause !== null ? (
        <Alert tone="warning">{`${pause.reason ?? 'A receiver asked to wait'}. Deliveries of this partner resume at ${dayTime(pause.until)}.`}</Alert>
      ) : null}
      <DataGrid<DeliveryRow>
        id="partner-deliveries"
        label="Deliveries"
        source={source}
        refreshKey={scope.path('')}
        rowKey={(d) => d.id}
        search="by user or click id"
        emptyText="No deliveries in this range."
        onRowClick={(d) => setOpen(d.id)}
        filters={[
          RANGE_FILTER,
          { key: 'kind', label: 'Event', type: 'select', options: [{ value: '', label: 'All events' }, ...[...kinds].map(([value, label]) => ({ value, label }))] },
          { key: 'integration', label: 'Integration', type: 'select', options: [{ value: '', label: 'All integrations' }, ...(integrations.data?.rows ?? []).map((i) => ({ value: i.id, label: i.name }))] },
          { key: 'outcome', label: 'Outcome', type: 'select', options: [{ value: '', label: 'Any outcome' }, ...OUTCOMES.map((o) => ({ value: o, label: outcomeLabel(o) }))] },
        ]}
        columns={[
          { key: 'id', label: 'ID', render: (d) => <IdCell id={d.id} /> },
          { key: 'event', label: 'Event', render: (d) => factLabel(d.event, kinds) },
          { key: 'userId', label: 'User', render: (d) => (d.userId === null ? 'Visitor' : <span title={d.userId}>{shortId(d.userId)}</span>) },
          { key: 'clickId', label: 'Click ID', render: (d) => d.clickId ?? '-' },
          { key: 'linkId', label: 'Link', render: (d) => linkName(d.linkId) },
          { key: 'postback', label: 'Postback', render: (d) => <PostbackCell d={d} /> },
          { key: 'outcome', label: 'Outcome', render: (d) => <OutcomeBadge outcome={d.outcome} /> },
          { key: 'attempts', label: 'Attempts', kind: 'number' },
          { key: 'createdAt', label: 'Created', render: (d) => <TimeCell at={d.createdAt} /> },
        ]}
      />
      {open !== null ? <DeliveryDrawer deliveryId={open} linkName={linkName} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

export default function PartnerDeliveries(): ReactNode {
  return <DeliveriesPanel />;
}

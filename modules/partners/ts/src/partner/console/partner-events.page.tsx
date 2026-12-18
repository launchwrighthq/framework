/** @jsxImportSource react */
// The Events page of the partner console: every fact of the partner, the newest first, with the
// filters range, event, link and a search over the user id and the click id, and the state of
// each delivery of a fact as a chip. A row opens the event drawer with its deliveries; a user
// opens the user drawer on its Events tab.
import { consolePage, DataGrid, type GridQuery, TimeCell, useConsole } from '@launchwrighthq/console/react';
import { type ReactNode, useState } from 'react';
import type { FactView } from '../../http/events.mts';
import { DeliveryDrawer } from './delivery-drawer.tsx';
import { EventDrawer } from './event-drawer.tsx';
import { partnerRange } from './figures.tsx';
import { IdCell, linkFilter, RANGE_FILTER, UserCell, useLinks } from './grid-filters.tsx';
import { DeliveryChip, type DeliveryRow } from './integrations-data.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { factLabel, useFactKinds, UserDrawer } from './user-drawer.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/events',
  permission: 'events.read',
  kinds: ['partner'],
  title: 'Events',
  nav: partnerNav('events'),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Events panel, for the partner console and the Events tab of the operator. */
export function EventsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const kinds = useFactKinds();
  const links = useLinks();
  const [user, setUser] = useState<string | null>(null);
  const [event, setEvent] = useState<FactView | null>(null);
  const [delivery, setDelivery] = useState<string | null>(null);
  const [sent, setSent] = useState<Readonly<Record<string, DeliveryRow[]>> | null>(null);
  const names = new Map(links.map((l) => [l.id, l.name]));
  const linkName = (id: string | null): string => (id === null ? '-' : (names.get(id) ?? '-'));
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const text = q.filters.q?.trim() ?? '';
    const query = {
      range: partnerRange(q.filters.range),
      page: q.page,
      pageSize: q.pageSize,
      ...(q.filters.kind ? { kinds: q.filters.kind } : {}),
      ...(q.filters.link ? { linkId: q.filters.link } : {}),
      ...(text === '' ? {} : UUID.test(text) ? { userId: text } : { clickId: text }),
    };
    const page = await client.get<{ rows: FactView[]; total: number }>(scope.path('/events'), query, signal);
    const ids = page.rows.map((f) => f.id).join(',');
    setSent(ids === '' ? {} : (await client.get<{ rows: Record<string, DeliveryRow[]> }>(scope.path('/deliveries/of-events'), { factIds: ids }, signal)).rows);
    return page;
  };
  const chips = (f: FactView): ReactNode => {
    const ds = sent?.[f.id] ?? [];
    if (ds.length === 0) return '-';
    return (
      <span className="lw-partners-chips">
        {ds.map((d) => (
          <DeliveryChip key={d.id} d={d} />
        ))}
      </span>
    );
  };
  return (
    <>
      <PanelHead level={level} title="Events" />
      <DataGrid<FactView>
        id="partner-events"
        label="Events"
        source={source}
        refreshKey={scope.path('')}
        rowKey={(f) => f.id}
        search="by user or click id"
        emptyText="No events in this range."
        onRowClick={setEvent}
        filters={[
          RANGE_FILTER,
          { key: 'kind', label: 'Event', type: 'select', options: [{ value: '', label: 'All events' }, ...[...kinds].map(([value, label]) => ({ value, label }))] },
          linkFilter(links),
        ]}
        columns={[
          { key: 'id', label: 'ID', render: (f) => <IdCell id={f.id} /> },
          { key: 'kind', label: 'Event', render: (f) => factLabel(f.kind, kinds) },
          { key: 'user', label: 'User', render: (f) => <UserCell userId={f.userId} name={f.name} onOpen={setUser} /> },
          { key: 'clickId', label: 'Click ID', render: (f) => f.clickId ?? '-' },
          { key: 'linkId', label: 'Link', render: (f) => linkName(f.linkId) },
          { key: 'postbacks', label: 'Postbacks', render: chips },
          { key: 'createdAt', label: 'Created', render: (f) => <TimeCell at={f.createdAt} /> },
        ]}
      />
      {event !== null ? (
        <EventDrawer
          fact={event}
          deliveries={sent?.[event.id]}
          kinds={kinds}
          linkName={linkName}
          onDelivery={(id) => {
            setEvent(null);
            setDelivery(id);
          }}
          onUser={(id) => {
            setEvent(null);
            setUser(id);
          }}
          onClose={() => setEvent(null)}
        />
      ) : null}
      {delivery !== null ? <DeliveryDrawer deliveryId={delivery} linkName={linkName} onClose={() => setDelivery(null)} /> : null}
      {user !== null && scope.canRead('users.read') ? <UserDrawer userId={user} tab="events" onClose={() => setUser(null)} /> : null}
    </>
  );
}

export default function PartnerEvents(): ReactNode {
  return <EventsPanel />;
}

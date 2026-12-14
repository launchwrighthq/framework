/** @jsxImportSource react */
// The Events page of the partner console: every fact of the partner, the newest first, with the
// filters range, event, link and a search over the user id and the click id. A user opens the
// user drawer on its Events tab. The postback chips come with integrations.
import { consolePage, DataGrid, type GridQuery, useConsole } from '@launchwrighthq/console/react';
import { SectionHead } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { FactView } from '../../http/events.mts';
import { dayTime, partnerRange } from './figures.tsx';
import { linkFilter, RANGE_FILTER, UserCell, useLinks } from './grid-filters.tsx';
import { usePartnerScope } from './scope.tsx';
import { factLabel, useFactKinds, UserDrawer } from './user-drawer.tsx';

export const meta = consolePage({
  path: '/events',
  permission: 'events.read',
  kinds: ['partner'],
  title: 'Events',
  nav: { group: 'grow', label: 'Events', icon: 'activity', order: 40 },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Events panel, for the partner console and the Events tab of the operator. */
export function EventsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const kinds = useFactKinds();
  const links = useLinks();
  const [user, setUser] = useState<string | null>(null);
  const names = new Map(links.map((l) => [l.id, l.name]));
  const source = (q: GridQuery, signal: AbortSignal) => {
    const text = q.filters.q?.trim() ?? '';
    const query = {
      range: partnerRange(q.filters.range),
      page: q.page,
      pageSize: q.pageSize,
      ...(q.filters.kind ? { kinds: q.filters.kind } : {}),
      ...(q.filters.link ? { linkId: q.filters.link } : {}),
      ...(text === '' ? {} : UUID.test(text) ? { userId: text } : { clickId: text }),
    };
    return client.get<{ rows: FactView[]; total: number }>(scope.path('/events'), query, signal);
  };
  return (
    <>
      <SectionHead level={level} title="Events" />
      <DataGrid<FactView>
        id="partner-events"
        label="Events"
        source={source}
        refreshKey={scope.path('')}
        rowKey={(f) => f.id}
        search="by user or click id"
        emptyText="No events in this range."
        filters={[
          RANGE_FILTER,
          { key: 'kind', label: 'Event', type: 'select', options: [{ value: '', label: 'All events' }, ...[...kinds].map(([value, label]) => ({ value, label }))] },
          linkFilter(links),
        ]}
        columns={[
          { key: 'id', label: 'ID', kind: 'id' },
          { key: 'kind', label: 'Event', render: (f) => factLabel(f.kind, kinds) },
          { key: 'user', label: 'User', render: (f) => <UserCell userId={f.userId} name={f.name} onOpen={setUser} /> },
          { key: 'clickId', label: 'Click ID', render: (f) => f.clickId ?? '-' },
          { key: 'linkId', label: 'Link', render: (f) => (f.linkId === null ? '-' : (names.get(f.linkId) ?? '-')) },
          { key: 'postbacks', label: 'Postbacks', render: () => '-' },
          { key: 'createdAt', label: 'Created', render: (f) => dayTime(f.createdAt) },
        ]}
      />
      {user !== null && scope.canRead('users.read') ? <UserDrawer userId={user} tab="events" onClose={() => setUser(null)} /> : null}
    </>
  );
}

export default function PartnerEvents(): ReactNode {
  return <EventsPanel />;
}

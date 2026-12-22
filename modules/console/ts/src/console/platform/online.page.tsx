import type { ReactNode } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { DataGrid } from '../../react/services/data-grid.tsx';
import { usePoll } from '../../react/services/data.mts';
import { TimeCell } from '../../react/services/grid-cells.tsx';
import { HeaderCounter } from '../../react/services/header-items.tsx';
import { consolePage } from '../../react/services/page.mts';
import { HeaderSlot } from '../../react/services/page-actions.tsx';
import { ActorCell } from '../shared/actor-cell.tsx';
import { canReadPeople, lookupPeople, type Person } from '../shared/people.mts';
import { countryName, metaText, OnlineByCountry, OnlineByPage, type PresenceRow, useOnline } from '../shared/realtime.tsx';
import { RealtimeOverview } from '../shared/realtime-overview.tsx';
import '../../react/services/css/realtime.css';

export const meta = consolePage({
  path: '/online',
  permission: 'console.analytics.read',
  scope: 'platform',
  title: 'console.nav.realtime',
  nav: { group: 'overview', parent: 'realtime', label: 'console.nav.online', icon: 'radar', order: 10 },
});

/** The users online now (presence of the `analytics` module): the map with the figures, the pages, the countries and the list. */
export default function Online(): ReactNode {
  const { client, can, me } = useConsole();
  const online = useOnline();
  const rows = online.data?.rows;
  const ids = (rows ?? []).map((r) => r.actorId).join(',');
  const peopleOn = canReadPeople(me.modules, can);
  const people = usePoll((signal) => (peopleOn && ids !== '' ? lookupPeople(client, ids.split(','), signal) : Promise.resolve(new Map<string, Person>())), null, { key: ids });
  return (
    <>
      <HeaderSlot>
        <HeaderCounter icon="activity" value={online.data?.count} label="Online now" />
      </HeaderSlot>
      <RealtimeOverview online={online} />
      <div className="lw-console-realtime-row">
        <OnlineByPage online={online} />
        <OnlineByCountry online={online} />
      </div>
      <DataGrid<PresenceRow>
        id="online"
        label="Online users"
        rows={rows}
        error={online.error}
        onRetry={online.refresh}
        rowKey={(r) => r.actorId}
        emptyText="Nobody is online now."
        emptyIcon="radar"
        emptyDescription="A user shows here while the app sends a heartbeat."
        columns={[
          { key: 'actorId', label: 'User', grow: true, minWidth: 220, render: (r) => <ActorCell id={r.actorId} person={people.data?.get(r.actorId)} /> },
          { key: 'country', label: 'Country', render: (r) => countryName(metaText(r, 'country') ?? '-') },
          { key: 'page', label: 'Page', render: (r) => metaText(r, 'page') ?? '-' },
          { key: 'lastBeatAt', label: 'Last beat', sortable: true, render: (r) => <TimeCell at={r.lastBeatAt} /> },
        ]}
      />
    </>
  );
}

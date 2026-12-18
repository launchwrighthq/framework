import type { ReactNode } from 'react';
import { StatStrip } from '../../react/services/charts.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { DataGrid } from '../../react/services/data-grid.tsx';
import { usePoll } from '../../react/services/data.mts';
import { TimeCell } from '../../react/services/grid-cells.tsx';
import { HeaderCounter } from '../../react/services/header-items.tsx';
import { consolePage } from '../../react/services/page.mts';
import { HeaderSlot } from '../../react/services/page-actions.tsx';
import { ActorCell } from '../shared/actor-cell.tsx';
import { PageEmpty } from '../shared/page-empty.tsx';
import { canReadPeople, lookupPeople, type Person } from '../shared/people.mts';
import { countBy, metaText, OnlineByPage, OnlineMap, type PresenceRow, useOnline } from '../shared/realtime.tsx';

export const meta = consolePage({
  path: '/online',
  permission: 'console.analytics.read',
  scope: 'platform',
  title: 'console.nav.realtime',
  nav: { group: 'overview', parent: 'realtime', label: 'console.nav.online', icon: 'radar', order: 10 },
});

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (code: string | null): string => (code && /^[A-Z]{2}$/.test(code) ? (regions.of(code) ?? code) : (code ?? '-'));

/** The users online now (presence of the `analytics` module): the figures, the map, the pages and the list. */
export default function Online(): ReactNode {
  const { client, can, me } = useConsole();
  const online = useOnline();
  const rows = online.data?.rows;
  const ids = (rows ?? []).map((r) => r.actorId).join(',');
  const peopleOn = canReadPeople(me.modules, can);
  const people = usePoll((signal) => (peopleOn && ids !== '' ? lookupPeople(client, ids.split(','), signal) : Promise.resolve(new Map<string, Person>())), null, { key: ids });
  const loading = online.data === undefined && online.error === null;
  return (
    <>
      <HeaderSlot>
        <HeaderCounter icon="activity" value={online.data?.count} label="Online now" />
      </HeaderSlot>
      <StatStrip
        label="Online now"
        loading={loading}
        cells={[
          { key: 'online', label: 'Online now', value: String(online.data?.count ?? 0), hint: 'Users with a heartbeat in the presence window' },
          { key: 'countries', label: 'Countries', value: String(countBy(rows ?? [], 'country').length) },
          { key: 'pages', label: 'Pages', value: String(countBy(rows ?? [], 'page').length) },
        ]}
      />
      <div className="lw-console-card-row" data-columns="2">
        <OnlineMap online={online} />
        <OnlineByPage online={online} />
      </div>
      {rows !== undefined && rows.length === 0 && online.error === null ? (
        <PageEmpty icon="radar" title="Nobody is online now." text="A user shows here while the app sends a heartbeat." />
      ) : (
        <DataGrid<PresenceRow>
          id="online"
          label="Online users"
          rows={rows}
          error={online.error}
          onRetry={online.refresh}
          rowKey={(r) => r.actorId}
          columns={[
            { key: 'actorId', label: 'User', grow: true, minWidth: 220, render: (r) => <ActorCell id={r.actorId} person={people.data?.get(r.actorId)} /> },
            { key: 'country', label: 'Country', render: (r) => countryName(metaText(r, 'country')) },
            { key: 'page', label: 'Page', render: (r) => metaText(r, 'page') ?? '-' },
            { key: 'lastBeatAt', label: 'Last beat', sortable: true, render: (r) => <TimeCell at={r.lastBeatAt} /> },
          ]}
        />
      )}
    </>
  );
}

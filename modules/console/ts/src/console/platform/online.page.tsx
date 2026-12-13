import { StatCard } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { DataGrid } from '../../react/services/data-grid.tsx';
import { usePoll } from '../../react/services/data.mts';
import { consolePage } from '../../react/services/page.mts';

/**
 * The fields of `GET /online` that this page reads. The endpoint file imports the optional peer
 * `@launchwrighthq/analytics`, so a type import of it fails the type check of a project without
 * the peer.
 */
interface PresenceRow {
  actorId: string;
  meta: Record<string, unknown>;
  lastBeatAt: string;
}

interface PresenceView {
  count: number;
  rows: readonly PresenceRow[];
}

export const meta = consolePage({
  path: '/online',
  permission: 'console.analytics.read',
  scope: 'platform',
  nav: { group: 'overview', label: 'console.nav.online', icon: 'activity', order: 10 },
});

/** The users online now (presence of the `analytics` module). Reads again every 10 s. */
export default function Online(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<PresenceView>('/online', undefined, signal), 10_000);
  return (
    <>
      <div className="lw-console-stat-strip">
        <StatCard label="Online now" value={poll.data?.count ?? '…'} hint="Users with a heartbeat in the presence window" />
      </div>
      <DataGrid<PresenceRow>
        id="online"
        label="Online users"
        rows={poll.data?.rows}
        error={poll.error}
        onRetry={poll.refresh}
        rowKey={(r) => r.actorId}
        emptyText="Nobody is online now."
        columns={[
          { key: 'actorId', label: 'User', kind: 'id' },
          { key: 'lastBeatAt', label: 'Last beat', kind: 'relative' },
          { key: 'meta', label: 'Details', grow: true, render: (r) => (Object.keys(r.meta).length > 0 ? JSON.stringify(r.meta) : '') },
        ]}
      />
    </>
  );
}

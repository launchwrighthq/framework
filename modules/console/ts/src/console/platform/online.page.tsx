import { EmptyState, StatCard } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { consolePage } from '../../react/services/page.mts';

/**
 * The fields of `GET /online` that this page reads. The endpoint file imports the optional peer
 * `@launchwrighthq/analytics`, so a type import of it fails the type check of a project without
 * the peer.
 */
interface PresenceView {
  count: number;
  rows: ReadonlyArray<{ actorId: string; meta: Record<string, unknown>; lastBeatAt: string }>;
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
  const rows = poll.data?.rows ?? [];
  return (
    <>
      <div className="lw-console-stat-strip">
        <StatCard label="Online now" value={poll.data?.count ?? '…'} hint="Users with a heartbeat in the presence window" />
      </div>
      <div className="lw-console-grid">
        <div className="lw-console-scroll">
          <table className="lw-console-table" aria-label="Online users">
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Last beat</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.actorId}>
                  <td className="lw-console-cell-id">{r.actorId}</td>
                  <td>{r.lastBeatAt}</td>
                  <td>{Object.keys(r.meta).length > 0 ? JSON.stringify(r.meta) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {poll.data !== undefined && rows.length === 0 ? <EmptyState className="lw-console-empty" title="Nobody is online now." /> : null}
      </div>
    </>
  );
}

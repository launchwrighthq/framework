import type { ReactNode } from 'react';
import type { StatStripCell } from '../../react/services/charts.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { HeaderCounter } from '../../react/services/header-items.tsx';
import { consolePage } from '../../react/services/page.mts';
import { HeaderSlot } from '../../react/services/page-actions.tsx';
import { WidgetBoard } from '../../react/services/widgets.tsx';
import { useOnlineCount, UserFigures } from './user-figures.tsx';
import { GENERIC_WIDGETS } from './widgets.tsx';

export const meta = consolePage({
  path: '/',
  permission: null,
  nav: { group: 'overview', parent: 'dashboard', label: 'console.nav.dashboard', icon: 'gauge', order: 10 },
});

/** The pending approvals, or a skipped poll without `approvals`. */
function usePendingApprovals(): { on: boolean; pending: number | undefined; loading: boolean } {
  const { client, can, me } = useConsole();
  const on = me.modules.includes('approvals') && can('approvals.read');
  const poll = usePoll((signal) => client.get<{ pending: number }>('/approvals/count', undefined, signal), 30_000, { skip: !on, cacheKey: 'approvals.count' });
  return { on, pending: poll.data?.pending, loading: poll.data === undefined && poll.error === null };
}

/**
 * The dashboard: the live counters in the header, the user figures with the change of the week, and
 * the widget board with the generic widgets and the widgets the app gives `ConsoleApp`.
 */
export default function Dashboard(): ReactNode {
  const online = useOnlineCount(15_000);
  const approvals = usePendingApprovals();
  const extra: StatStripCell[] = approvals.on
    ? [{ key: 'approvals', label: 'Waiting approvals', value: approvals.pending === undefined ? '-' : new Intl.NumberFormat('en-US').format(approvals.pending), loading: approvals.loading }]
    : [];
  return (
    <>
      {online.on || approvals.on ? (
        <HeaderSlot>
          {online.on ? <HeaderCounter icon="activity" value={online.data?.count} label="Online now" /> : null}
          {approvals.on ? <HeaderCounter icon="circle-check" value={approvals.pending} label="Waiting approvals" /> : null}
        </HeaderSlot>
      ) : null}
      <UserFigures label="Today" extra={extra} />
      <WidgetBoard widgets={GENERIC_WIDGETS} />
    </>
  );
}

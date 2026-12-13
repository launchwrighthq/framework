// The generic dashboard widgets. Each one shows only when its module is installed and the
// operator holds its leaf. A failed read throws through `useWidgetData`, so the frame shows it; a
// read over an answer on screen dims the body under the progress bar of the frame.
import { Badge, BlockSkeleton } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback } from 'react';
import type { AuditPageView } from '../../audit/http/audit.mts';
import { shortId } from '../../react/services/cell-format.mts';
import { useConsole } from '../../react/services/context.tsx';
import { useRangePoll } from '../../react/services/charts.tsx';
import { usePoll } from '../../react/services/data.mts';
import { Link } from '../../react/services/router.tsx';
import type { RangeSpan } from '../../react/services/ranges.mts';
import { useWidgetData } from '../../react/services/widget-frame.tsx';
import { defineWidget, type WidgetDef, type WidgetProps } from '../../react/services/widgets.tsx';

function Operator(): ReactNode {
  const { me } = useConsole();
  return (
    <dl>
      <dt>User</dt>
      <dd className="lw-console-cell-id" title={me.actor.userId}>
        {shortId(me.actor.userId)}
      </dd>
      <dt>Tenant</dt>
      <dd className="lw-console-cell-id" title={me.tenant.id}>
        {shortId(me.tenant.id)}
      </dd>
      <dt>Leaves</dt>
      <dd>{me.permissions.length}</dd>
    </dl>
  );
}

/** One figure at the size of `lw-console-stat`: 32 px type at line height 1.2. */
const STAT_PLACEHOLDER = <BlockSkeleton height={38} />;
/** The five rows of the recent changes list. */
const LIST_PLACEHOLDER = <BlockSkeleton height={5 * 24} />;

function PendingApprovals(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ pending: number }>('/approvals/count', undefined, signal), 30_000);
  const data = useWidgetData(poll);
  if (data === undefined) return STAT_PLACEHOLDER;
  return (
    <p>
      <span className="lw-console-stat">{data.pending}</span> <Link to="/approvals?state=pending">pending</Link>
    </p>
  );
}

function OnlineNow(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ count: number }>('/online', undefined, signal), 15_000);
  const data = useWidgetData(poll);
  return data === undefined ? STAT_PLACEHOLDER : <p className="lw-console-stat">{data.count}</p>;
}

function RecentAudit({ range }: WidgetProps): ReactNode {
  const { client } = useConsole();
  const read = useCallback(
    (span: RangeSpan, _compare: boolean, signal: AbortSignal) =>
      client.get<AuditPageView>('/audit', { limit: 5, ...(span.from === null ? {} : { from: new Date(span.from).toISOString() }), to: new Date(span.to).toISOString() }, signal),
    [client],
  );
  const poll = useRangePoll(read, range ?? 'all', { intervalMs: 60_000, keep: true });
  const data = useWidgetData(poll);
  if (data === undefined) return LIST_PLACEHOLDER;
  return (
    <ul>
      {data.rows.map((r) => (
        <li key={r.id}>
          <Badge>{r.action}</Badge> {r.entity} {r.entityId} by {r.actorId}
        </li>
      ))}
    </ul>
  );
}

export const GENERIC_WIDGETS: readonly WidgetDef[] = [
  defineWidget({ id: 'console.operator', title: 'Signed in', component: Operator }),
  defineWidget({ id: 'approvals.pending', title: 'Approvals', module: 'approvals', permission: 'approvals.read', placeholder: STAT_PLACEHOLDER, component: PendingApprovals }),
  defineWidget({ id: 'analytics.online', title: 'Online now', module: 'analytics', permission: 'console.analytics.read', placeholder: STAT_PLACEHOLDER, component: OnlineNow }),
  defineWidget({
    id: 'audit.recent',
    title: 'Recent changes',
    module: 'audit',
    permission: 'audit.read',
    span: 2,
    ranges: ['today', '7d', '30d', 'all'],
    defaultRange: 'all',
    placeholder: LIST_PLACEHOLDER,
    component: RecentAudit,
  }),
];

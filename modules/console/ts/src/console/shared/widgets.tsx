// The generic dashboard widgets. Each one shows only when its module is installed and the
// operator holds its leaf.
import { Badge } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { AuditPageView } from '../../audit/http/audit.mts';
import { shortId } from '../../react/services/cell-format.mts';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { Link } from '../../react/services/router.tsx';
import { defineWidget, type WidgetDef } from '../../react/services/widgets.tsx';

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

function PendingApprovals(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ pending: number }>('/approvals/count', undefined, signal), 30_000);
  return (
    <p>
      <span className="lw-console-stat">{poll.data?.pending ?? '…'}</span> <Link to="/approvals?state=pending">pending</Link>
    </p>
  );
}

function OnlineNow(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ count: number }>('/online', undefined, signal), 15_000);
  return <p className="lw-console-stat">{poll.data?.count ?? '…'}</p>;
}

function RecentAudit(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<AuditPageView>('/audit', { limit: 5 }, signal), 60_000);
  return (
    <ul>
      {(poll.data?.rows ?? []).map((r) => (
        <li key={r.id}>
          <Badge>{r.action}</Badge> {r.entity} {r.entityId} by {r.actorId}
        </li>
      ))}
    </ul>
  );
}

export const GENERIC_WIDGETS: readonly WidgetDef[] = [
  defineWidget({ id: 'console.operator', title: 'Signed in', component: Operator }),
  defineWidget({ id: 'approvals.pending', title: 'Approvals', module: 'approvals', permission: 'approvals.read', component: PendingApprovals }),
  defineWidget({ id: 'analytics.online', title: 'Online now', module: 'analytics', permission: 'console.analytics.read', component: OnlineNow }),
  defineWidget({ id: 'audit.recent', title: 'Recent changes', module: 'audit', permission: 'audit.read', span: 2, component: RecentAudit }),
];

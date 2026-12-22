// The generic dashboard widgets. Each one shows only when its module is installed and the
// operator holds its leaf. A failed read throws through `useWidgetData`, so the frame shows it; a
// read over an answer on screen dims the body under the progress bar of the frame.
import { BlockSkeleton, EmptyState } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback } from 'react';
import type { AuditPageView } from '../../audit/http/audit.mts';
import { BarList } from '../../react/services/bar-list.tsx';
import { useRangePoll } from '../../react/services/chart-range.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { TimeCell } from '../../react/services/grid-cells.tsx';
import type { RangeSpan } from '../../react/services/ranges.mts';
import { Link } from '../../react/services/router.tsx';
import { useWidgetData } from '../../react/services/widget-frame.tsx';
import { defineWidget, type WidgetDef, type WidgetProps } from '../../react/services/widgets.tsx';
import { IdCopy } from './actor-cell.tsx';
import { countBy, MAP_PLACEHOLDER, OnlineMapView, type PresenceView } from './realtime.tsx';
import { type AcquisitionView, NewUsersBars } from './user-figures.tsx';

function Operator(): ReactNode {
  const { me } = useConsole();
  return (
    <dl>
      <dt>Name</dt>
      <dd>{me.operator?.name ?? me.operator?.email ?? '-'}</dd>
      <dt>Role</dt>
      <dd>{me.operator?.role ?? '-'}</dd>
      <dt>Tenant</dt>
      <dd>
        <IdCopy id={me.tenant.id} />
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
/** The bars of the new users chart. */
const CHART_PLACEHOLDER = <BlockSkeleton height={240} />;

const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);

function PendingApprovals(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ pending: number }>('/approvals/count', undefined, signal), 30_000);
  const data = useWidgetData(poll);
  if (data === undefined) return STAT_PLACEHOLDER;
  return (
    <p>
      <span className="lw-console-stat">{count(data.pending)}</span> <Link to="/approvals?state=pending">pending</Link>
    </p>
  );
}

/** The online count and the users online per page. */
function OnlineNow(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<PresenceView>('/online', undefined, signal), 15_000, { cacheKey: 'online.rows' });
  const data = useWidgetData(poll);
  if (data === undefined) return STAT_PLACEHOLDER;
  const pages = countBy(data.rows, 'page').map((c) => ({ key: c.key, label: c.key, value: c.value, share: c.share }));
  return (
    <>
      <p className="lw-console-stat">{count(data.count)}</p>
      {pages.length > 0 ? <BarList label="Users online now by page" rows={pages} top={4} formatValue={count} /> : null}
    </>
  );
}

/** The users online now on the world map. */
function RealtimeMap(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<PresenceView>('/online', undefined, signal), 15_000, { cacheKey: 'online.rows' });
  const data = useWidgetData(poll);
  if (data === undefined) return MAP_PLACEHOLDER;
  return <OnlineMapView rows={data.rows} loading={false} />;
}

/** The new users per day of the last 30 days by source (`audience`). */
function NewUsers(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<AcquisitionView>('/audience/acquisition', { by: 'source', mode: 'new', range: '30d' }, signal), null, { cacheKey: 'audience.acquisition:new:30d' });
  const data = useWidgetData(poll);
  if (data === undefined) return CHART_PLACEHOLDER;
  return <NewUsersBars data={data} />;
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
  if (data.rows.length === 0) return <EmptyState title="No changes in this range" />;
  return (
    <ul className="lw-console-recent">
      {data.rows.map((r) => (
        <li key={r.id}>
          <code>{r.action}</code> {r.entity ?? ''} <TimeCell at={r.at} />
        </li>
      ))}
    </ul>
  );
}

export const GENERIC_WIDGETS: readonly WidgetDef[] = [
  defineWidget({
    id: 'analytics.realtime',
    title: 'Realtime users',
    hint: 'Users with a heartbeat in the presence window, by country',
    group: 'console.nav.group.overview',
    icon: 'globe',
    module: 'analytics',
    permission: 'console.analytics.read',
    span: 2,
    placeholder: MAP_PLACEHOLDER,
    component: RealtimeMap,
  }),
  defineWidget({
    id: 'analytics.online',
    title: 'Online now',
    hint: 'Users with a heartbeat in the presence window, by page',
    group: 'console.nav.group.overview',
    icon: 'activity',
    module: 'analytics',
    permission: 'console.analytics.read',
    placeholder: STAT_PLACEHOLDER,
    component: OnlineNow,
  }),
  defineWidget({
    id: 'audience.new-users',
    title: 'New users',
    hint: 'Per day by source, last 30 days',
    group: 'console.nav.group.audience',
    icon: 'chart-column',
    module: 'audience',
    permission: 'audience.read',
    span: 2,
    placeholder: CHART_PLACEHOLDER,
    component: NewUsers,
  }),
  defineWidget({
    id: 'approvals.pending',
    title: 'Approvals',
    hint: 'Requests with no answer yet',
    group: 'console.nav.group.operations',
    icon: 'circle-check',
    module: 'approvals',
    permission: 'approvals.read',
    placeholder: STAT_PLACEHOLDER,
    component: PendingApprovals,
  }),
  defineWidget({
    id: 'audit.recent',
    title: 'Recent changes',
    hint: 'The five newest entries of the audit log',
    group: 'console.nav.group.operations',
    icon: 'scroll-text',
    module: 'audit',
    permission: 'audit.read',
    span: 2,
    ranges: ['today', '7d', '30d', 'all'],
    defaultRange: 'all',
    placeholder: LIST_PLACEHOLDER,
    component: RecentAudit,
  }),
  defineWidget({ id: 'console.operator', title: 'Signed in', hint: 'Your name, role and tenant', group: 'console.nav.group.overview', icon: 'user-round', component: Operator }),
];

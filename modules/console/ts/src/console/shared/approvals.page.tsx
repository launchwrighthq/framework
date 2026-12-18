import type { ApprovalCountView, ApprovalKindView, ApprovalPageView, ApprovalView } from '../../services/wire.mts';
import type { ReactNode } from 'react';
import { StatStrip } from '../../react/services/charts.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { DataGrid, type GridQuery } from '../../react/services/data-grid.tsx';
import { gridQuery } from '../../react/services/endpoint-grid.tsx';
import { type PillTone, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';
import { useNavigate } from '../../react/services/router.tsx';
import { ActorCell } from './actor-cell.tsx';
import { useListTotals } from './list-totals.mts';
import { canReadPeople, type Person, withPeople } from './people.mts';

export const meta = consolePage({
  path: '/approvals',
  permission: 'approvals.read',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.approvals', icon: 'circle-check', order: 20 },
  navCount: async (client, signal) => (await client.get<ApprovalCountView>('/approvals/count', undefined, signal)).pending,
});

export const STATE_TONE: Record<ApprovalView['state'], PillTone> = { pending: 'warning', approved: 'success', rejected: 'error', cancelled: 'neutral' };
const STATES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
const STATE_LABEL: Record<ApprovalView['state'], string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

type ApprovalRow = ApprovalView & { requester: Person | null; reviewer: Person | null };

/** The count of each state over the queue. */
function ApprovalFigures(): ReactNode {
  const totals = useListTotals('/approvals', 'state', STATES, 30_000);
  return (
    <StatStrip
      label="Approval requests"
      loading={totals.data === undefined && totals.error === null}
      cells={STATES.map((s) => ({ key: s, label: STATE_LABEL[s], value: new Intl.NumberFormat('en-US').format(totals.data?.[s] ?? 0) }))}
    />
  );
}

/** The approval queue of the tenant, for an operator with `approvals.read`. A row opens the review page. */
export default function Approvals(): ReactNode {
  const { client, can, me } = useConsole();
  const navigate = useNavigate();
  const kinds = usePoll((signal) => client.get<ApprovalKindView[]>('/approvals/kinds', undefined, signal), null);
  const people = canReadPeople(me.modules, can);
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const page = await client.get<ApprovalPageView>('/approvals', gridQuery(q), signal);
    const requested = await withPeople(client, page.rows, (r) => r.requestedBy, { read: people, signal });
    const reviewed = await withPeople(client, page.rows, (r) => r.reviewedBy, { read: people, signal });
    return { rows: page.rows.map((r, i): ApprovalRow => ({ ...r, requester: requested[i]?.person ?? null, reviewer: reviewed[i]?.person ?? null })), total: page.total };
  };
  return (
    <>
      <ApprovalFigures />
      <DataGrid<ApprovalRow>
        id="approvals"
        label="Approval requests"
        source={source}
        rowKey={(r) => r.id}
        onRowClick={(r) => void navigate(`/approvals/${r.id}`)}
        refreshMs={30_000}
        filters={[
          { key: 'state', label: 'State', type: 'chips', options: [{ value: '', label: 'All' }, ...STATES.map((s) => ({ value: s, label: STATE_LABEL[s] }))] },
          { key: 'kind', label: 'Kind', type: 'select', options: [{ value: '', label: 'Any kind' }, ...(kinds.data ?? []).map((k) => ({ value: k.kind, label: k.kind }))] },
        ]}
        columns={[
          { key: 'kind', label: 'Kind', render: (r) => <code>{r.kind}</code> },
          { key: 'state', label: 'State', render: (r) => <StatePill tone={STATE_TONE[r.state]}>{STATE_LABEL[r.state]}</StatePill> },
          { key: 'requestedBy', label: 'Requested by', minWidth: 200, render: (r) => <ActorCell id={r.requestedBy} person={r.requester} /> },
          { key: 'createdAt', label: 'Waiting since', render: (r) => <TimeCell at={r.createdAt} /> },
          { key: 'reviewedBy', label: 'Reviewed by', minWidth: 200, render: (r) => <ActorCell id={r.reviewedBy} person={r.reviewer} /> },
        ]}
      />
    </>
  );
}

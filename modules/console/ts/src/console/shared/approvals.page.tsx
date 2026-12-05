import type { ApprovalKindView, ApprovalView } from '../../services/wire.mts';
import { Badge, type BadgeTone } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { consolePage } from '../../react/services/page.mts';
import { useNavigate } from '../../react/services/router.tsx';

export const meta = consolePage({
  path: '/approvals',
  permission: 'approvals.read',
  nav: { group: 'operations', label: 'console.nav.approvals', icon: 'check', order: 10 },
});

export const STATE_TONE: Record<ApprovalView['state'], BadgeTone> = { pending: 'warning', approved: 'success', rejected: 'error', cancelled: 'neutral' };

/** The approval queue of the tenant, for an operator with `approvals.read`. A row opens the review page. */
export default function Approvals(): ReactNode {
  const { client } = useConsole();
  const navigate = useNavigate();
  const kinds = usePoll((signal) => client.get<ApprovalKindView[]>('/approvals/kinds', undefined, signal), null);
  return (
    <EndpointGrid<ApprovalView>
      id="approvals"
      label="Approval requests"
      module="approvals"
      path="/approvals"
      rowKey={(r) => r.id}
      onRowClick={(r) => void navigate(`/approvals/${r.id}`)}
      refreshMs={30_000}
      filters={[
        {
          key: 'state',
          label: 'State',
          type: 'select',
          options: [
            { value: '', label: 'Any state' },
            { value: 'pending', label: 'Pending' },
            { value: 'approved', label: 'Approved' },
            { value: 'rejected', label: 'Rejected' },
            { value: 'cancelled', label: 'Cancelled' },
          ],
        },
        { key: 'kind', label: 'Kind', type: 'select', options: [{ value: '', label: 'Any kind' }, ...(kinds.data ?? []).map((k) => ({ value: k.kind, label: k.kind }))] },
      ]}
      columns={[
        { key: 'kind', label: 'Kind' },
        { key: 'state', label: 'State', render: (r) => <Badge tone={STATE_TONE[r.state]}>{r.state}</Badge> },
        { key: 'requestedBy', label: 'Requested by' },
        { key: 'createdAt', label: 'Created', kind: 'datetime' },
        { key: 'reviewedBy', label: 'Reviewed by' },
      ]}
    />
  );
}

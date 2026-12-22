import { useNow } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { CellLines, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/entitlements',
  permission: 'payments.read',
  scope: 'platform',
  nav: { group: 'overview', parent: 'payments', label: 'console.nav.entitlements', icon: 'ticket', order: 30 },
});

// A local copy of the wire type `EntitlementView` of `@launchwrighthq/payments/console`.
interface EntitlementRow {
  id: string;
  subjectType: string;
  subjectId: string;
  feature: string;
  source: string;
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
  active: boolean;
}

/** A second purchase waits for the end of the first one, so a paid row can start later. */
function State({ row }: { row: EntitlementRow }): ReactNode {
  const now = useNow({ tickMs: 0 });
  if (row.active) return <StatePill tone="success">active</StatePill>;
  if (row.revokedAt === null && Date.parse(row.validFrom) > now) return <StatePill tone="info">upcoming</StatePill>;
  return <StatePill tone="neutral">ended</StatePill>;
}

/** The features that the users and tenants hold (`GET /v1/console/payments/entitlements` of `payments`). */
export default function Entitlements(): ReactNode {
  return (
    <EndpointGrid<EntitlementRow>
      id="payments-entitlements"
      label="Entitlements"
      module="payments"
      path="/payments/entitlements"
      rowKey={(r) => r.id}
      filters={[
        { key: 'feature', label: 'Feature', type: 'text' },
        { key: 'userId', label: 'User', type: 'text' },
      ]}
      columns={[
        { key: 'feature', label: 'Feature', render: (r) => <code>{r.feature}</code> },
        { key: 'subjectId', label: 'Holder', grow: true, render: (r) => <CellLines lines={[r.subjectId, r.subjectType]} /> },
        { key: 'source', label: 'Source' },
        { key: 'validFrom', label: 'From', render: (r) => <TimeCell at={r.validFrom} /> },
        { key: 'validUntil', label: 'Until', render: (r) => (r.validUntil ? <TimeCell at={r.validUntil} /> : 'No end') },
        { key: 'active', label: 'State', render: (r) => <State row={r} /> },
      ]}
    />
  );
}

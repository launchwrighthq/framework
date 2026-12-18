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
  validUntil: string | null;
  active: boolean;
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
        { key: 'validUntil', label: 'Until', render: (r) => (r.validUntil ? <TimeCell at={r.validUntil} /> : 'No end') },
        { key: 'active', label: 'State', render: (r) => (r.active ? <StatePill tone="success">active</StatePill> : <StatePill tone="neutral">ended</StatePill>) },
      ]}
    />
  );
}

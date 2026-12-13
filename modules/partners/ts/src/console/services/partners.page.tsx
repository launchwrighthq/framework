/** @jsxImportSource react */
// The Partners page of the operator console: every partner with its owner, its figures and its
// state, a state filter and a search, and the New partner dialog.
import { consolePage, EndpointGrid, type GridColumn, refreshAll, useConsole, useNavigate } from '@launchwrighthq/console/react';
import { Badge, type BadgeTone, Button, SectionHead } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { PartnerView } from '../http/partners.mts';
import { NewPartnerDialog } from './new-partner.tsx';

export const meta = consolePage({
  path: '/partners',
  permission: 'partners.read',
  title: 'Partners',
  nav: { group: 'growth', label: 'Partners', icon: 'link', order: 40 },
});

const STATE: Record<PartnerView['status'], { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'success' },
  inactive: { label: 'Off', tone: 'neutral' },
  removed: { label: 'Removed', tone: 'error' },
};

/** Minor units as a sum, `12,480.20 USD`. */
export const money = (minor: number, currency: string): string =>
  `${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export function StateBadge({ status }: { status: PartnerView['status'] }): ReactNode {
  return <Badge tone={STATE[status].tone}>{STATE[status].label}</Badge>;
}

const COLUMNS: GridColumn<PartnerView>[] = [
  {
    key: 'name',
    label: 'Partner',
    grow: true,
    render: (p) => (
      <span className="lw-partners-cell">
        <span>{p.name}</span>
        <small>{p.slug}</small>
      </span>
    ),
  },
  { key: 'owner', label: 'Owner', render: (p) => p.ownerName ?? p.ownerEmail ?? p.ownerId },
  { key: 'links', label: 'Links', kind: 'number' },
  { key: 'integrations', label: 'Integrations', render: (p) => (p.integrations.length === 0 ? 'none' : p.integrations.join(', ')) },
  { key: 'offers', label: 'Offer', render: (p) => (p.offers.length === 0 ? 'Off' : p.offers.join(', ')) },
  { key: 'users', label: 'Users', kind: 'number' },
  {
    key: 'netMinor',
    label: 'Net revenue, all time',
    render: (p) => (
      <span className="lw-partners-cell">
        <span>{money(p.netMinor, p.currency)}</span>
        <small>gross {money(p.grossMinor, p.currency)}</small>
      </span>
    ),
  },
  { key: 'createdAt', label: 'Created', kind: 'date' },
  { key: 'status', label: 'State', render: (p) => <StateBadge status={p.status} /> },
];

export default function Partners(): ReactNode {
  const { can } = useConsole();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <SectionHead
        level={1}
        title="Partners"
        description="Every partner, its owner, its links and its money."
        actions={can('partners.write') ? <Button onClick={() => setCreating(true)}>New partner</Button> : null}
      />
      <EndpointGrid<PartnerView>
        id="partners"
        label="Partners"
        module="partners"
        path="/partners"
        search="partners"
        filters={[
          {
            key: 'state',
            label: 'State',
            type: 'select',
            options: [
              { value: '', label: 'Active and off' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Off' },
              { value: 'removed', label: 'Removed' },
              { value: 'all', label: 'All' },
            ],
          },
        ]}
        rowKey={(p) => p.id}
        columns={COLUMNS}
        onRowClick={(p) => void navigate(`/partners/${p.slug}`)}
      />
      {creating ? (
        <NewPartnerDialog
          onClose={() => setCreating(false)}
          onCreated={(p) => {
            setCreating(false);
            refreshAll();
            void navigate(`/partners/${p.slug}`);
          }}
        />
      ) : null}
    </>
  );
}

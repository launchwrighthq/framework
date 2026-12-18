/** @jsxImportSource react */
// The Partners page of the operator console: the program of the last 30 days against the 30 days
// before, every partner with its owner, its figures and its state, the state chips and a search,
// and the New partner dialog.
import {
  consolePage,
  EndpointGrid,
  type GridColumn,
  PageHeader,
  PersonCell,
  type PillTone,
  refreshAll,
  shortId,
  StatePill,
  StatStrip,
  type StatStripCell,
  TimeCell,
  useConsole,
  useNavigate,
  usePoll,
} from '@launchwrighthq/console/react';
import { type ReactNode, useState } from 'react';
import type { PartnerFiguresView } from '../http/figures.mts';
import type { PartnerView } from '../http/partners.mts';
import { count } from '../../partner/console/figures.tsx';
import { NewPartnerDialog } from './new-partner.tsx';

export const meta = consolePage({
  path: '/partners',
  permission: 'partners.read',
  title: 'Partners',
  nav: { group: 'growth', label: 'console.nav.partners', icon: 'handshake', order: 40, parent: 'growth' },
});

const STATE: Record<PartnerView['status'], { label: string; tone: PillTone }> = {
  active: { label: 'Active', tone: 'success' },
  inactive: { label: 'Off', tone: 'neutral' },
  removed: { label: 'Removed', tone: 'error' },
};

/** Minor units as a sum, `12,480.20 USD`. */
export const money = (minor: number, currency: string): string =>
  `${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export function StateBadge({ status }: { status: PartnerView['status'] }): ReactNode {
  return <StatePill tone={STATE[status].tone}>{STATE[status].label}</StatePill>;
}

type Delta = Pick<StatStripCell, 'delta'>;
const deltaOf = (current: number, prior: number | undefined): Delta => (prior === undefined ? {} : { delta: { current, prior } });

/** The earnings of the period in the currency with the most of them, and the change in that currency. */
function earnedCell(f: PartnerFiguresView | undefined): StatStripCell {
  const main = [...(f?.current.earned ?? [])].sort((a, b) => b.minor - a.minor)[0];
  if (f === undefined || main === undefined) return { key: 'earned', label: 'Earned, 30 days', value: f === undefined ? '-' : '0', hint: 'By every partner' };
  const others = f.current.earned.filter((m) => m.currency !== main.currency).map((m) => money(m.minor, m.currency));
  return {
    key: 'earned',
    label: 'Earned, 30 days',
    value: money(main.minor, main.currency),
    hint: others.length > 0 ? `and ${others.join(', ')}` : 'By every partner',
    ...deltaOf(main.minor, f.prior.earned.find((m) => m.currency === main.currency)?.minor ?? 0),
  };
}

/** The new partners, the claims, the confirmed claims and the earnings of 30 days, and the open requests. */
function PartnerFigures(): ReactNode {
  const { client, can } = useConsole();
  const figures = usePoll((signal) => client.get<PartnerFiguresView>('/partners-figures', undefined, signal), 60_000);
  // The open requests are a count of now: a request leaves the queue at its review, so no prior period exists.
  const requests = usePoll((signal) => client.get<{ total: number }>('/partner-requests', { state: 'pending', page: 1, pageSize: 1 }, signal), 60_000, { skip: !can('approvals.read') });
  const f = figures.data;
  const cells: StatStripCell[] = [
    { key: 'partners', label: 'New partners, 30 days', value: f === undefined ? '-' : count(f.current.partners), hint: f === undefined ? undefined : `${count(f.active)} active now`, ...deltaOf(f?.current.partners ?? 0, f?.prior.partners) },
    { key: 'claims', label: 'Claims, 30 days', value: f === undefined ? '-' : count(f.current.claims), hint: 'Through partner links', ...deltaOf(f?.current.claims ?? 0, f?.prior.claims) },
    { key: 'confirmed', label: 'Confirmed, 30 days', value: f === undefined ? '-' : count(f.current.confirmed), hint: 'Claims that count', ...deltaOf(f?.current.confirmed ?? 0, f?.prior.confirmed) },
    earnedCell(f),
    ...(can('approvals.read') ? [{ key: 'requests', label: 'Open requests', value: requests.data === undefined ? '-' : count(requests.data.total), hint: 'Now', loading: requests.data === undefined && requests.error === null }] : []),
  ];
  return <StatStrip label="Partner program, last 30 days" loading={f === undefined && figures.error === null} cells={cells} />;
}

const COLUMNS: GridColumn<PartnerView>[] = [
  {
    key: 'name',
    label: 'Partner',
    grow: true,
    render: (p) => (
      <span className="lw-partners-cell">
        <span>{p.name}</span>
        <small className="lw-partners-mono">{p.slug}</small>
      </span>
    ),
  },
  { key: 'owner', label: 'Owner', render: (p) => <PersonCell name={p.ownerName ?? p.ownerEmail ?? shortId(p.ownerId)} handle={p.ownerName === null ? null : p.ownerEmail} /> },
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
  { key: 'createdAt', label: 'Created', render: (p) => <TimeCell at={p.createdAt} /> },
  { key: 'status', label: 'State', render: (p) => <StateBadge status={p.status} /> },
];

export default function Partners(): ReactNode {
  const { can } = useConsole();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader description="Every partner, its owner, its links and its money." {...(can('partners.write') ? { primary: { label: 'New partner', onClick: () => setCreating(true) } } : {})} />
      <PartnerFigures />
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
            type: 'chips',
            options: [
              { value: '', label: 'Active and off' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Off' },
              { value: 'removed', label: 'Removed' },
            ],
          },
        ]}
        emptyText="No partner here. New partner adds the first one."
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

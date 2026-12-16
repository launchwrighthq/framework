/** @jsxImportSource react */
// The Payments page of the partner console: the tiles of the range and the payments of the users of
// the partner, each with the payment label of the product. It mounts only while the payments
// switch of the partner is on.
import { consolePage, DataGrid, type GridQuery, useConsole } from '@launchwrighthq/console/react';
import { SectionHead } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { count, dayTime, money, partnerRange } from './figures.tsx';
import { linkFilter, RANGE_FILTER, UserCell, useLinks } from './grid-filters.tsx';
import { Tile } from './overview-widgets.tsx';
import { usePartnerScope } from './scope.tsx';
import { UserDrawer } from './user-drawer.tsx';

export const meta = consolePage({
  path: '/payments',
  permission: 'payments.read',
  feature: 'payments',
  kinds: ['partner'],
  title: 'Payments',
  nav: { group: 'money', label: 'Payments', icon: 'card', order: 10 },
});

export interface PaymentRow {
  paymentId: string;
  paidAt: string;
  userId: string;
  name: string | null;
  linkId: string | null;
  linkCode: number | null;
  label: string;
  driver: string | null;
  amountMinor: number;
  currency: string;
  daysAfterJoin: number | null;
}

interface Tiles {
  payments: number;
  payingUsers: number;
  renewals: number;
  amountMinor: number;
  refundedMinor: number;
  currency: string;
}

/** The Payments panel, for the partner console and the Payments tab of the operator. */
export function PaymentsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const links = useLinks();
  const [tiles, setTiles] = useState<Tiles | null>(null);
  const [user, setUser] = useState<string | null>(null);
  const names = new Map(links.map((l) => [l.id, l.name]));
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const query = { range: partnerRange(q.filters.range), page: q.page, pageSize: q.pageSize, ...(q.filters.link ? { linkId: q.filters.link } : {}) };
    const page = await client.get<{ tiles: Tiles; rows: PaymentRow[]; total: number }>(scope.path('/payments'), query, signal);
    setTiles(page.tiles);
    return page;
  };
  return (
    <>
      <SectionHead level={level} title="Payments" />
      {tiles !== null ? (
        <div className="lw-partners-tiles" role="group" aria-label="Payment tiles">
          <Tile label="Payments" value={count(tiles.payments)} />
          <Tile label="Net revenue" value={money(tiles.amountMinor, tiles.currency)} />
          <Tile label="Refunded" value={money(tiles.refundedMinor, tiles.currency)} />
          <Tile label="Paying users" value={count(tiles.payingUsers)} />
          <Tile label="Renewals" value={count(tiles.renewals)} />
        </div>
      ) : null}
      <DataGrid<PaymentRow>
        id="partner-payments"
        label="Payments"
        source={source}
        refreshKey={scope.path('')}
        rowKey={(p) => p.paymentId}
        emptyText="No payments in this range."
        filters={[RANGE_FILTER, linkFilter(links)]}
        columns={[
          { key: 'paidAt', label: 'Paid at', render: (p) => dayTime(p.paidAt) },
          { key: 'user', label: 'User', grow: true, render: (p) => <UserCell userId={p.userId} name={p.name} onOpen={setUser} /> },
          { key: 'link', label: 'Link', render: (p) => (p.linkId === null ? '-' : (names.get(p.linkId) ?? `c${p.linkCode ?? ''}`)) },
          { key: 'label', label: 'Kind' },
          { key: 'driver', label: 'Provider', render: (p) => p.driver ?? '-' },
          { key: 'amountMinor', label: 'Net amount', render: (p) => money(p.amountMinor, p.currency) },
          { key: 'daysAfterJoin', label: 'Days after join', render: (p) => (p.daysAfterJoin === null ? '-' : String(p.daysAfterJoin)) },
        ]}
      />
      {user !== null && scope.canRead('users.read') ? <UserDrawer userId={user} {...(tiles !== null ? { currency: tiles.currency } : {})} onClose={() => setUser(null)} /> : null}
    </>
  );
}

export default function PartnerPayments(): ReactNode {
  return <PaymentsPanel />;
}

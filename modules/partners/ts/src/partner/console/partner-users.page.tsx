/** @jsxImportSource react */
// The Users page of the partner console: the users who joined through the links of the partner,
// with the filters range, link, goal and a search, the columns of the product after the framework
// columns, and the user drawer.
import { consolePage, DataGrid, type GridColumn, type GridQuery, PersonCell, StatePill, TimeCell, useConsole, usePoll } from '@launchwrighthq/console/react';
import { type ReactNode, useState } from 'react';
import { money, partnerRange, shows } from './figures.tsx';
import { linkFilter, RANGE_FILTER, useLinks } from './grid-filters.tsx';
import { PanelHead } from './panel-head.tsx';
import type { GoalRow } from './partner-goals.page.tsx';
import { usePartnerScope } from './scope.tsx';
import { type PartnerUserView, UserDrawer, userName } from './user-drawer.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/users',
  permission: 'users.read',
  kinds: ['partner'],
  title: 'Users',
  nav: partnerNav('users'),
});

interface UserPage {
  rows: PartnerUserView[];
  total: number;
  columns: Array<{ name: string; label: string }>;
  currency: string;
}

/** What the last page says of the table. `paid`: its rows hold the paid sum. */
type UserShape = Pick<UserPage, 'columns' | 'currency'> & { paid: boolean; total: number | null };

function columns(page: UserShape): GridColumn<PartnerUserView>[] {
  return [
    {
      key: 'user',
      label: 'User',
      grow: true,
      render: (u) => <PersonCell name={userName(u)} handle={u.name !== null ? u.email : null} />,
    },
    { key: 'joinedAt', label: 'Joined', render: (u) => <TimeCell at={u.joinedAt} /> },
    { key: 'linkName', label: 'Link' },
    { key: 'clickId', label: 'Click ID', render: (u) => u.clickId ?? '-' },
    { key: 'country', label: 'Country', render: (u) => u.country ?? '-' },
    { key: 'goals', label: 'Goals', render: (u) => (u.goals.length === 0 ? <StatePill tone="neutral">None</StatePill> : <StatePill tone="success">{`Goal met: ${u.goals.length}`}</StatePill>) },
    { key: 'utm', label: 'UTM', render: (u) => [u.utm.utm_source, u.utm.utm_medium].filter((v) => v !== undefined).join(' / ') || '-' },
    ...(page.paid ? [{ key: 'paidMinor', label: 'Paid', render: (u: PartnerUserView) => ((u.paidMinor ?? 0) === 0 ? '-' : money(u.paidMinor ?? 0, page.currency)) }] : []),
    ...page.columns.map((c): GridColumn<PartnerUserView> => ({ key: `col.${c.name}`, label: c.label, render: (u) => String(u.columns[c.name] ?? '-') })),
  ];
}

/** The Users panel, for the partner console and the Users tab of the operator. */
export function UsersPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const links = useLinks();
  const goals = usePoll((signal) => client.get<{ rows: GoalRow[] }>(scope.path('/goals'), undefined, signal), null, { key: scope.path(''), skip: !scope.canRead('goals.read') });
  const [shape, setShape] = useState<UserShape>({ columns: [], currency: 'USD', paid: false, total: null });
  const [open, setOpen] = useState<string | null>(null);
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const text = q.filters.q?.trim() ?? '';
    const query = {
      range: partnerRange(q.filters.range),
      page: q.page,
      pageSize: q.pageSize,
      ...(q.filters.link ? { linkId: q.filters.link } : {}),
      ...(q.filters.goal ? { goal: Number(q.filters.goal) } : {}),
      ...(text === '' ? {} : { q: text }),
    };
    const page = await client.get<UserPage>(scope.path('/users'), query, signal);
    setShape({ columns: page.columns, currency: page.currency, paid: shows(page.rows, 'paidMinor'), total: page.total });
    return page;
  };
  const goalOptions = [{ value: '', label: 'All goals' }, ...(goals.data?.rows ?? []).map((g) => ({ value: String(g.number), label: `${g.number}. ${g.name}` }))];
  return (
    <>
      <PanelHead level={level} title="Users" status={shape.total !== null ? <StatePill tone="neutral">{`${shape.total.toLocaleString('en-US')} in range`}</StatePill> : null} />
      <DataGrid<PartnerUserView>
        id="partner-users"
        label="Users"
        source={source}
        refreshKey={scope.path('')}
        rowKey={(u) => u.userId}
        search="by name, email or click id"
        emptyText="No users in this range."
        onRowClick={(u) => setOpen(u.userId)}
        filters={[RANGE_FILTER, linkFilter(links), { key: 'goal', label: 'Goal', type: 'select', options: goalOptions }]}
        columns={columns(shape)}
      />
      {open !== null ? <UserDrawer userId={open} currency={shape.currency} columns={shape.columns} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

export default function PartnerUsers(): ReactNode {
  return <UsersPanel />;
}

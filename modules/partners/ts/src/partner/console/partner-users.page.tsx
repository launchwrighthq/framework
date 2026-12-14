/** @jsxImportSource react */
// The Users page of the partner console: the users who joined through the links of the partner,
// with the filters range, link, goal and a search, the columns of the product after the framework
// columns, and the user drawer.
import { consolePage, DataGrid, type GridColumn, type GridQuery, useConsole, usePoll } from '@launchwrighthq/console/react';
import { Badge, SectionHead } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { money, partnerRange, shortDay } from './figures.tsx';
import { linkFilter, RANGE_FILTER, useLinks } from './grid-filters.tsx';
import type { GoalRow } from './partner-goals.page.tsx';
import { usePartnerScope } from './scope.tsx';
import { type PartnerUserView, UserDrawer, userName } from './user-drawer.tsx';

export const meta = consolePage({
  path: '/users',
  permission: 'users.read',
  kinds: ['partner'],
  title: 'Users',
  nav: { group: 'audience', label: 'Users', icon: 'users', order: 10 },
});

interface UserPage {
  rows: PartnerUserView[];
  total: number;
  columns: Array<{ name: string; label: string }>;
  currency: string;
}

function columns(page: Pick<UserPage, 'columns' | 'currency'>): GridColumn<PartnerUserView>[] {
  return [
    {
      key: 'user',
      label: 'User',
      grow: true,
      render: (u) => (
        <span className="lw-partners-stack">
          <span>{userName(u)}</span>
          {u.email !== null && u.name !== null ? <small>{u.email}</small> : null}
        </span>
      ),
    },
    { key: 'joinedAt', label: 'Joined', render: (u) => shortDay(u.joinedAt) },
    { key: 'linkName', label: 'Link' },
    { key: 'clickId', label: 'Click ID', render: (u) => u.clickId ?? '-' },
    { key: 'country', label: 'Country', render: (u) => u.country ?? '-' },
    { key: 'goals', label: 'Goals', render: (u) => (u.goals.length === 0 ? 'None' : `Goal met: ${u.goals.length}`) },
    { key: 'utm', label: 'UTM', render: (u) => [u.utm.utm_source, u.utm.utm_medium].filter((v) => v !== undefined).join(' / ') || '-' },
    { key: 'paidMinor', label: 'Paid', render: (u) => (u.paidMinor === 0 ? '-' : money(u.paidMinor, page.currency)) },
    ...page.columns.map((c): GridColumn<PartnerUserView> => ({ key: `col.${c.name}`, label: c.label, render: (u) => String(u.columns[c.name] ?? '-') })),
  ];
}

/** The Users panel, for the partner console and the Users tab of the operator. */
export function UsersPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const links = useLinks();
  const goals = usePoll((signal) => client.get<{ rows: GoalRow[] }>(scope.path('/goals'), undefined, signal), null, { key: scope.path(''), skip: !scope.canRead('goals.read') });
  const [shape, setShape] = useState<Pick<UserPage, 'columns' | 'currency'> & { total: number | null }>({ columns: [], currency: 'USD', total: null });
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
    setShape({ columns: page.columns, currency: page.currency, total: page.total });
    return page;
  };
  const goalOptions = [{ value: '', label: 'All goals' }, ...(goals.data?.rows ?? []).map((g) => ({ value: String(g.number), label: `${g.number}. ${g.name}` }))];
  return (
    <>
      <SectionHead level={level} title="Users" status={shape.total !== null ? <Badge>{`${shape.total.toLocaleString('en-US')} in range`}</Badge> : null} />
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

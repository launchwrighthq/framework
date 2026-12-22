import { type ReactNode, useMemo } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { useWrite } from '../../react/services/data.mts';
import type { GridFilter } from '../../react/services/data-grid.tsx';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { PersonCell, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { consolePage } from '../../react/services/page.mts';
import { Link, useSearchParams } from '../../react/services/router.tsx';
import { NewUsersChart, UserFigures } from './user-figures.tsx';
import '../../react/services/css/cell.css';

export const meta = consolePage({
  path: '/users',
  permission: 'users.read',
  nav: { group: 'overview', parent: 'users', label: 'console.nav.users', icon: 'users', order: 10 },
});

/**
 * Filters that another module registers on the users endpoint, such as `reach` and `telegram` of
 * `audience`. A link that sets one opens the page with a select that shows the value and clears it.
 */
const LINKED_FILTERS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'reach', label: 'Reach' },
  { key: 'telegram', label: 'Telegram' },
];

function useLinkedFilters(): GridFilter[] {
  const [params] = useSearchParams();
  const signature = LINKED_FILTERS.map((f) => params.get(f.key) ?? '').join('\n');
  return useMemo(
    () =>
      LINKED_FILTERS.flatMap((f, i) => {
        const value = signature.split('\n')[i] ?? '';
        return value === '' ? [] : [{ key: f.key, label: f.label, type: 'select' as const, options: [{ value: '', label: 'Any' }, { value, label: value }] }];
      }),
    [signature],
  );
}

/** `UserView` of `@launchwrighthq/auth/console`. A local copy: the console package does not depend on `auth`. */
interface UserRow {
  id: string;
  email: string | null;
  displayName: string;
  locale: string;
  status: string;
  createdAt: string;
}

const STATUS_TONE = { active: 'success', blocked: 'error' } as const;

/**
 * The users of the tenant, newest first (`GET /v1/console/users` of `auth`), under the user figures
 * and the new users chart. An operator with `auth.impersonate` starts an impersonation; the console
 * then reloads as that user. `auth.revoke` signs a user out everywhere.
 */
export default function Users(): ReactNode {
  const { client, can } = useConsole();
  const linked = useLinkedFilters();
  const impersonate = useWrite((userId: string) => client.post('/impersonate', { userId }), {
    done: false,
    onDone: () => window.location.reload(),
    refusals: {
      'auth.impersonate.escalation': 'This user holds leaves that you do not hold.',
      'auth.impersonate.nested': 'Stop the current impersonation first.',
      'auth.user.blocked': 'This account is blocked.',
    },
  });
  const signOut = useWrite((userId: string) => client.post<{ ended: number }>(`/users/${encodeURIComponent(userId)}/sign-out`), { key: (userId) => userId });
  const actions = (r: UserRow): RowAction[] => {
    const name = r.email ?? r.displayName;
    return [
      ...(can('auth.impersonate') && r.status === 'active'
        ? [
            {
              id: 'impersonate',
              label: 'Impersonate',
              confirm: { title: `Sign in as ${name}?`, body: 'The audit log records each action with your id.' },
              run: async () => {
                await impersonate.run(r.id);
              },
            },
          ]
        : []),
      ...(can('auth.revoke')
        ? [
            {
              id: 'sign-out',
              label: 'Sign out everywhere',
              danger: true,
              confirm: { title: `Sign ${name} out everywhere?`, body: 'Each browser of the user must sign in again.', danger: true },
              run: async () => {
                await signOut.run(r.id);
              },
            },
          ]
        : []),
    ];
  };
  return (
    <>
      <UserFigures />
      <NewUsersChart />
      <EndpointGrid<UserRow>
        id="users"
        label="Users"
        module="auth"
        path="/users"
        rowKey={(r) => r.id}
        search="users"
        filters={linked}
        rowActions={actions}
        columns={[
          { key: 'id', label: 'Id', kind: 'copy', hidden: true },
          {
            key: 'displayName',
            label: 'User',
            grow: true,
            minWidth: 240,
            render: (r) => (
              <Link to={`/users/${encodeURIComponent(r.id)}`} className="lw-console-person-link">
                <PersonCell name={r.displayName} handle={r.email} />
              </Link>
            ),
          },
          { key: 'locale', label: 'Language' },
          { key: 'status', label: 'Status', render: (r) => <StatePill tone={STATUS_TONE[r.status as keyof typeof STATUS_TONE] ?? 'neutral'}>{r.status}</StatePill> },
          { key: 'createdAt', label: 'Joined', render: (r) => <TimeCell at={r.createdAt} /> },
        ]}
      />
    </>
  );
}

import { Button } from '@launchwrighthq/ui/react';
import { type ReactNode, useMemo } from 'react';
import { shortId } from '../../react/services/cell-format.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { useWrite } from '../../react/services/data.mts';
import type { GridFilter } from '../../react/services/data-grid.tsx';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { consolePage } from '../../react/services/page.mts';
import { Link, useSearchParams } from '../../react/services/router.tsx';

export const meta = consolePage({
  path: '/users',
  permission: 'users.read',
  nav: { group: 'people', label: 'console.nav.users', icon: 'users', order: 10 },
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

/**
 * The users of the tenant, newest first (`GET /v1/console/users` of `auth`). An operator with
 * `auth.impersonate` starts an impersonation; the console then reloads as that user.
 */
export default function Users(): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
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
  return (
    <EndpointGrid<UserRow>
      id="users"
      label="Users"
      module="auth"
      path="/users"
      rowKey={(r) => r.id}
      search="users"
      filters={linked}
      columns={[
        { key: 'id', label: 'Id', hidden: true },
        {
          key: 'email',
          label: 'Email',
          render: (r) => (
            <Link to={`/users/${encodeURIComponent(r.id)}`}>
              {r.email ?? (
                <span className="lw-console-cell-id" title={r.id}>
                  {shortId(r.id)}
                </span>
              )}
            </Link>
          ),
        },
        { key: 'displayName', label: 'Name' },
        { key: 'status', label: 'Status', kind: 'status', cell: { tone: (v) => (v === 'active' ? 'success' : v === 'blocked' ? 'error' : 'neutral') } },
        { key: 'createdAt', label: 'Created', kind: 'datetime' },
        {
          key: 'actions',
          label: '',
          render: (r) =>
            can('auth.impersonate') && r.status === 'active' ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  if (await confirm({ title: `Sign in as ${r.email ?? r.id}?`, body: 'The audit log records each action with your id.' })) await impersonate.run(r.id);
                }}
              >
                Impersonate
              </Button>
            ) : null,
        },
      ]}
    />
  );
}

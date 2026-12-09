import { Button } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/sessions',
  permission: null,
  nav: { group: 'settings', label: 'console.nav.sessions', icon: 'clock', order: 20 },
});

/** `SessionView` of `@launchwrighthq/auth/console`. A local copy: the console package does not depend on `auth`. */
interface SessionRow {
  id: string;
  userId: string;
  kind: 'user' | 'impersonation';
  impersonatorId: string | null;
  method: string;
  audience: string;
  device: string | null;
  ip: string | null;
  country: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

/**
 * The live sessions (`GET /v1/console/sessions` of `auth`). An operator sees their own sessions;
 * with `auth.revoke`, every session of the tenant, and can revoke each one.
 */
export default function Sessions(): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const all = can('auth.revoke');
  const revoke = useWrite((id: string) => client.post(`/sessions/${id}/revoke`), { onDone: refreshAll });
  return (
    <EndpointGrid<SessionRow>
      id="sessions"
      label="Sessions"
      module="auth"
      path="/sessions"
      rowKey={(r) => r.id}
      filters={all ? [{ key: 'userId', label: 'User id', type: 'text' }] : []}
      columns={[
        { key: 'userId', label: 'User', hidden: !all },
        { key: 'device', label: 'Device' },
        { key: 'ip', label: 'Address' },
        { key: 'country', label: 'Country' },
        { key: 'method', label: 'Method', hidden: true },
        { key: 'audience', label: 'Audience' },
        { key: 'lastSeenAt', label: 'Last seen', kind: 'datetime' },
        { key: 'current', label: 'This browser', render: (r) => (r.current ? 'Yes' : '') },
        {
          key: 'actions',
          label: '',
          render: (r) => (
            <Button
              variant="danger"
              size="sm"
              onClick={async () => {
                const body = r.current ? 'This signs you out of the console.' : 'The browser of this session must sign in again.';
                if (await confirm({ title: 'Revoke this session?', body, danger: true })) await revoke.run(r.id);
              }}
            >
              Revoke
            </Button>
          ),
        },
      ]}
    />
  );
}

import type { ReactNode } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, useWrite } from '../../react/services/data.mts';
import { DataGrid, type GridQuery } from '../../react/services/data-grid.tsx';
import { gridQuery } from '../../react/services/endpoint-grid.tsx';
import { CellLines, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { Icon } from '../../react/services/icons.tsx';
import { consolePage } from '../../react/services/page.mts';
import { ActorCell } from './actor-cell.tsx';
import { canReadPeople, type Person, withPeople } from './people.mts';
import '../../react/services/css/cell.css';

export const meta = consolePage({
  path: '/sessions',
  permission: null,
  nav: { group: 'setup', parent: 'settings', label: 'console.nav.sessions', icon: 'monitor', order: 20 },
});

/** `SessionView` of `@launchwrighthq/auth/console`. A local copy: the console package does not depend on `auth`. */
interface SessionRow {
  id: string;
  userId: string;
  kind: 'user' | 'impersonation' | 'login-as';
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

const MOBILE = /iphone|ipad|android|mobile/i;
const regions = new Intl.DisplayNames(['en'], { type: 'region' });

/** The place line of a session: the country and the address, or "No location". */
export function placeOf(country: string | null, ip: string | null): string {
  const name = country && /^[A-Z]{2}$/.test(country) ? (regions.of(country) ?? country) : country;
  return [name, ip].filter(Boolean).join(', ') || 'No location';
}

/** The device of a session: a phone or a screen icon, the browser and system, and the place. */
function DeviceCell({ row }: { row: SessionRow }): ReactNode {
  return (
    <span className="lw-console-device">
      <span className="lw-console-device-icon" aria-hidden="true">
        <Icon name={row.device && MOBILE.test(row.device) ? 'smartphone' : 'monitor'} size={16} />
      </span>
      <CellLines lines={[row.device ?? 'Unknown device', placeOf(row.country, row.ip)]} />
    </span>
  );
}

/**
 * The live sessions (`GET /v1/console/sessions` of `auth`). An operator sees their own sessions;
 * with `auth.revoke`, every session of the tenant with its user, and can sign each one out.
 */
export default function Sessions(): ReactNode {
  const { client, can, me } = useConsole();
  const all = can('auth.revoke');
  const people = all && canReadPeople(me.modules, can);
  const revoke = useWrite((id: string) => client.post(`/sessions/${id}/revoke`), { onDone: refreshAll });
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const page = await client.get<{ rows: SessionRow[]; total: number }>('/sessions', gridQuery(q), signal);
    return { rows: await withPeople(client, page.rows, (r) => r.userId, { read: people, signal }), total: page.total };
  };
  const actions = (r: SessionRow): RowAction[] => [
    {
      id: 'sign-out',
      label: 'Sign out',
      danger: true,
      confirm: {
        title: r.current ? 'Sign out of this browser?' : 'Sign this session out?',
        body: r.current ? 'This signs you out of the console.' : 'The browser of this session must sign in again.',
        danger: true,
      },
      run: async () => {
        await revoke.run(r.id);
      },
    },
  ];
  return (
    <DataGrid<SessionRow & { person: Person | null }>
      id="sessions"
      label="Sessions"
      source={source}
      rowKey={(r) => r.id}
      filters={all ? [{ key: 'userId', label: 'User id', type: 'text' }] : []}
      rowActions={actions}
      columns={[
        { key: 'device', label: 'Device', grow: true, minWidth: 240, render: (r) => <DeviceCell row={r} /> },
        { key: 'userId', label: 'User', hidden: !all, minWidth: 200, render: (r) => <ActorCell id={r.userId} person={r.person} /> },
        { key: 'lastSeenAt', label: 'Active', render: (r) => <TimeCell at={r.lastSeenAt} /> },
        { key: 'createdAt', label: 'Signed in', render: (r) => <TimeCell at={r.createdAt} /> },
        { key: 'method', label: 'Method', hidden: true },
        { key: 'audience', label: 'Audience', hidden: true },
        {
          key: 'current',
          label: 'Kind',
          render: (r) =>
            r.current ? (
              <StatePill tone="primary">This browser</StatePill>
            ) : r.kind === 'user' ? null : (
              <StatePill tone="warning">{r.kind === 'impersonation' ? 'Impersonation' : 'Log in as'}</StatePill>
            ),
        },
      ]}
    />
  );
}

// The tabs of the user page that `auth` serves: the devices and the live sessions of one user.
// Other modules add their tabs through `ConsoleApp` `userTabs` (react/services/user-tabs.tsx).
import type { ReactNode } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { DataGrid } from '../../react/services/data-grid.tsx';
import { TimeCell } from '../../react/services/grid-cells.tsx';
import { defineUserTab, type UserTabDef } from '../../react/services/user-tabs.tsx';

/** `DeviceView` of `@launchwrighthq/auth/console`. A local copy: the console package does not depend on `auth`. */
interface DeviceRow {
  id: string;
  name: string | null;
  surface: string;
  browser: string | null;
  os: string | null;
  sessionCount: number;
  lastSeenAt: string;
}

/** The fields of `SessionView` of `@launchwrighthq/auth/console` that the tab shows. */
interface SessionRow {
  id: string;
  method: string;
  device: string | null;
  ip: string | null;
  country: string | null;
  lastSeenAt: string;
}

/** The alert of a tab whose rows did not load. While they load, the grid draws its skeleton rows. */
function failed(what: string, error: Error): ReactNode {
  return <p role="alert">The {what} of this user did not load: {error.message}</p>;
}

function Devices({ userId }: { userId: string }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ rows: DeviceRow[] }>(`/users/${encodeURIComponent(userId)}/devices`, undefined, signal), null, { key: userId });
  const rows = poll.data?.rows;
  if (rows === undefined && poll.error !== null) return failed('devices', poll.error);
  if (rows?.length === 0) return <p>This user has no device.</p>;
  return (
    <DataGrid<DeviceRow>
      id="user-devices"
      label="Devices of the user"
      plain
      rows={rows}
      rowKey={(d) => d.id}
      columns={[
        { key: 'name', label: 'Device', grow: true, render: (d) => d.name ?? ([d.browser, d.os].filter(Boolean).join(' on ') || '-') },
        { key: 'surface', label: 'Surface' },
        { key: 'sessionCount', label: 'Sessions', kind: 'number' },
        { key: 'lastSeenAt', label: 'Last seen', render: (r) => <TimeCell at={r.lastSeenAt} /> },
      ]}
    />
  );
}

function Sessions({ userId }: { userId: string }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ rows: SessionRow[] }>('/sessions', { userId, pageSize: 200 }, signal), null, { key: userId });
  const rows = poll.data?.rows;
  if (rows === undefined && poll.error !== null) return failed('sessions', poll.error);
  if (rows?.length === 0) return <p>This user has no live session.</p>;
  return (
    <DataGrid<SessionRow>
      id="user-sessions"
      label="Sessions of the user"
      plain
      rows={rows}
      rowKey={(r) => r.id}
      columns={[
        { key: 'device', label: 'Device', grow: true, render: (r) => r.device ?? '-' },
        { key: 'ip', label: 'Address', render: (r) => r.ip ?? '-' },
        { key: 'country', label: 'Country', render: (r) => r.country ?? '-' },
        { key: 'method', label: 'Method' },
        { key: 'lastSeenAt', label: 'Last seen', render: (r) => <TimeCell at={r.lastSeenAt} /> },
      ]}
    />
  );
}

/** The tabs of `auth`. The session list of another user needs `auth.revoke`. */
export const GENERIC_USER_TABS: readonly UserTabDef[] = [
  defineUserTab({ id: 'devices', label: 'Devices', module: 'auth', permission: 'users.read', order: 10, component: Devices }),
  defineUserTab({ id: 'sessions', label: 'Sessions', module: 'auth', permission: 'auth.revoke', order: 20, component: Sessions }),
];

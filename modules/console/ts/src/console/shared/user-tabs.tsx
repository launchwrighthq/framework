// The tabs of the user page that `auth` serves: the devices and the live sessions of one user.
// Other modules add their tabs through `ConsoleApp` `userTabs` (react/services/user-tabs.tsx).
import type { ReactNode } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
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

/** The text of a tab whose rows are not in: the error, or the load. */
function notLoaded(what: string, error: Error | null): ReactNode {
  if (error !== null) return <p role="alert">The {what} of this user did not load: {error.message}</p>;
  return <p aria-busy="true">Loading the {what} of this user.</p>;
}

function Devices({ userId }: { userId: string }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ rows: DeviceRow[] }>(`/users/${encodeURIComponent(userId)}/devices`, undefined, signal), null, { key: userId });
  const rows = poll.data?.rows;
  if (rows === undefined) return notLoaded('devices', poll.error);
  if (rows.length === 0) return <p>This user has no device.</p>;
  return (
    <table className="lw-console-table" aria-label="Devices of the user">
      <thead>
        <tr>
          <th scope="col">Device</th>
          <th scope="col">Surface</th>
          <th scope="col">Sessions</th>
          <th scope="col">Last seen</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((d) => (
          <tr key={d.id}>
            <td>{d.name ?? ([d.browser, d.os].filter(Boolean).join(' on ') || '-')}</td>
            <td>{d.surface}</td>
            <td>{d.sessionCount}</td>
            <td>{d.lastSeenAt}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Sessions({ userId }: { userId: string }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<{ rows: SessionRow[] }>('/sessions', { userId, pageSize: 200 }, signal), null, { key: userId });
  const rows = poll.data?.rows;
  if (rows === undefined) return notLoaded('sessions', poll.error);
  if (rows.length === 0) return <p>This user has no live session.</p>;
  return (
    <table className="lw-console-table" aria-label="Sessions of the user">
      <thead>
        <tr>
          <th scope="col">Device</th>
          <th scope="col">Address</th>
          <th scope="col">Country</th>
          <th scope="col">Method</th>
          <th scope="col">Last seen</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => (
          <tr key={s.id}>
            <td>{s.device ?? '-'}</td>
            <td>{s.ip ?? '-'}</td>
            <td>{s.country ?? '-'}</td>
            <td>{s.method}</td>
            <td>{s.lastSeenAt}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The tabs of `auth`. The session list of another user needs `auth.revoke`. */
export const GENERIC_USER_TABS: readonly UserTabDef[] = [
  defineUserTab({ id: 'devices', label: 'Devices', module: 'auth', permission: 'users.read', order: 10, component: Devices }),
  defineUserTab({ id: 'sessions', label: 'Sessions', module: 'auth', permission: 'auth.revoke', order: 20, component: Sessions }),
];

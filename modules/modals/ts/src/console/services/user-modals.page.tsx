// The modals tab of a user: the last 20 modals that one user saw, newest
// first.
import { consolePage, useConsole, useParams, usePoll } from '@launchwrighthq/console/react';
import { type ReactNode, useCallback } from 'react';
import type { UserModalView } from '../http/modals.mts';

export const meta = consolePage({
  path: '/users/:id/modals',
  permission: 'modals.read',
  title: 'Modals of a user',
});

/** The tab body: a user page mounts it with the id of its user. */
export function UserModals({ userId }: { userId: string }): ReactNode {
  const { client } = useConsole();
  const read = useCallback((signal: AbortSignal) => client.get<{ rows: UserModalView[] }>(`/users/${encodeURIComponent(userId)}/modals`, undefined, signal), [client, userId]);
  const poll = usePoll(read, null, { key: userId });
  const rows = poll.data?.rows;
  if (poll.error !== null && rows === undefined) return <p role="alert">The modals of this user did not load: {poll.error.message}</p>;
  if (rows === undefined) return <p aria-busy="true">Loading the modals of this user.</p>;
  if (rows.length === 0) return <p>This user saw no modal.</p>;
  return (
    <table className="lw-console-table" aria-label="Modals of the user">
      <thead>
        <tr>
          <th scope="col">Shown</th>
          <th scope="col">Modal</th>
          <th scope="col">Group</th>
          <th scope="col">Answer</th>
          <th scope="col">Surface</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.showId}>
            <td>{r.at}</td>
            <td>{r.modal}</td>
            <td>{r.variant ?? '-'}</td>
            <td>{r.outcome ?? 'no answer'}</td>
            <td>{r.surface}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The page of the tab, at `/users/:id/modals`. */
export default function UserModalsPage(): ReactNode {
  const { id = '' } = useParams();
  return <UserModals userId={id} />;
}

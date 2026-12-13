// The modals tab of a user: the last 20 modals that one user saw, newest
// first.
import { consolePage, DataGrid, type GridColumn, useConsole, useParams, usePoll } from '@launchwrighthq/console/react';
import { type ReactNode, useCallback } from 'react';
import type { UserModalView } from '../http/modals.mts';

export const meta = consolePage({
  path: '/users/:id/modals',
  permission: 'modals.read',
  title: 'Modals of a user',
});

const COLUMNS: GridColumn<UserModalView>[] = [
  { key: 'at', label: 'Shown' },
  { key: 'modal', label: 'Modal', grow: true },
  { key: 'variant', label: 'Group', render: (r) => r.variant ?? '-' },
  { key: 'outcome', label: 'Answer', render: (r) => r.outcome ?? 'no answer' },
  { key: 'surface', label: 'Surface' },
];

/** The tab body: a user page mounts it with the id of its user. */
export function UserModals({ userId }: { userId: string }): ReactNode {
  const { client } = useConsole();
  const read = useCallback((signal: AbortSignal) => client.get<{ rows: UserModalView[] }>(`/users/${encodeURIComponent(userId)}/modals`, undefined, signal), [client, userId]);
  const poll = usePoll(read, null, { key: userId });
  const rows = poll.data?.rows;
  return (
    <DataGrid<UserModalView>
      id="user.modals"
      label="Modals of the user"
      plain
      rows={rows}
      error={rows === undefined ? poll.error : null}
      onRetry={poll.refresh}
      rowKey={(r) => r.showId}
      emptyText="This user saw no modal."
      columns={COLUMNS}
    />
  );
}

/** The page of the tab, at `/users/:id/modals`. */
export default function UserModalsPage(): ReactNode {
  const { id = '' } = useParams();
  return <UserModals userId={id} />;
}

// One user: the account from `GET /v1/console/users/:id` of `auth`, then the
// tabs of the user. The tabs come from `GENERIC_USER_TABS` and from `ConsoleApp` `userTabs`;
// `?tab=<id>` selects one.
import { Badge, BlockSkeleton, Tabs } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll } from '../../react/services/data.mts';
import { consolePage } from '../../react/services/page.mts';
import { Link, useParams, useSearchParams } from '../../react/services/router.tsx';
import { UserTabContext, visibleUserTabs } from '../../react/services/user-tabs.tsx';
import { GENERIC_USER_TABS } from './user-tabs.tsx';

export const meta = consolePage({ path: '/users/:id', permission: 'users.read', title: 'User' });

/** The fields of `UserDetailView` of `@launchwrighthq/auth/console` that the page shows. */
interface UserDetail {
  id: string;
  email: string | null;
  displayName: string;
  status: string;
  createdAt: string;
  sessions: { live: number; lastSeenAt: string | null };
}

/** The placeholder height of the account list: five rows of a term and a value, 8 px apart. */
const ACCOUNT_HEIGHT = 160;

function Account({ user }: { user: UserDetail }): ReactNode {
  return (
    <dl>
      <dt>Name</dt>
      <dd>{user.displayName}</dd>
      <dt>Email</dt>
      <dd>{user.email ?? '-'}</dd>
      <dt>Status</dt>
      <dd>
        <Badge tone={user.status === 'active' ? 'success' : 'error'}>{user.status}</Badge>
      </dd>
      <dt>Created</dt>
      <dd>{user.createdAt}</dd>
      <dt>Live sessions</dt>
      <dd>{user.sessions.live}</dd>
    </dl>
  );
}

export default function User(): ReactNode {
  const { client, can, me } = useConsole();
  const { id = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const poll = usePoll((signal) => client.get<UserDetail>(`/users/${encodeURIComponent(id)}`, undefined, signal), null, { key: id });
  const tabs = visibleUserTabs([...GENERIC_USER_TABS, ...useContext(UserTabContext)], can, me.modules);
  const asked = search.get('tab');
  const selected = tabs.find((t) => t.id === asked)?.id ?? tabs[0]?.id;
  const select = (tab: string): void => {
    const next = new URLSearchParams(search);
    next.set('tab', tab);
    setSearch(next);
  };
  return (
    <>
      <Link to="/users">Back to the users</Link>
      {poll.error !== null ? <p role="alert">The user did not load: {poll.error.message}</p> : null}
      {poll.data === undefined && poll.error === null ? <BlockSkeleton height={ACCOUNT_HEIGHT} /> : null}
      {poll.data !== undefined ? <Account user={poll.data} /> : null}
      {selected === undefined ? null : (
        <Tabs
          label="User tabs"
          value={selected}
          onChange={select}
          items={tabs.map((t) => {
            const Component = t.component;
            return { id: t.id, label: t.label, content: () => <Component userId={id} /> };
          })}
        />
      )}
    </>
  );
}

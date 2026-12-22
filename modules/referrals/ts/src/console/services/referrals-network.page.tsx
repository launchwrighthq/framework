/** @jsxImportSource react */
// The Network tab of the Referrals page: pick a user, then see the rate, the people and the earnings
// of each level of their network, their reward totals, and the claim that brought them in. `?user=` holds
// the user, so a link from the Claims tab opens one network.
import { consolePage, DataGrid, type GridColumn, Icon, Link, shortId, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Button, Card, EmptyState, Input } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useState } from 'react';
import type { UserNetworkView } from '../http/network.mts';

export const meta = consolePage({
  path: '/referrals/network',
  permission: 'referrals.read',
  title: 'Referrals',
  section: 'Referrals',
  tab: { label: 'Network', order: 30 },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Level = UserNetworkView['levels'][number];

const earnedText = (l: Level): string =>
  Object.entries(l.earned)
    .map(([kind, amount]) => `${amount} ${kind}`)
    .join(', ');

type Total = UserNetworkView['totals'][number];

const LEVEL_COLUMNS: GridColumn<Level>[] = [
  { key: 'depth', label: 'Level', kind: 'number' },
  { key: 'rate', label: 'Rate', render: (l) => `${(l.rate / 100).toFixed(2)} %` },
  { key: 'people', label: 'People', kind: 'number' },
  { key: 'pending', label: 'Not confirmed', kind: 'number' },
  { key: 'earned', label: 'Earned', render: earnedText },
];

const TOTAL_COLUMNS: GridColumn<Total>[] = [
  { key: 'kind', label: 'Kind' },
  { key: 'earned', label: 'Earned', kind: 'number' },
  { key: 'claimed', label: 'Claimed', kind: 'number' },
  { key: 'cancelled', label: 'Cancelled', kind: 'number' },
  { key: 'held', label: 'In dispute', kind: 'number' },
  { key: 'display', label: 'To claim' },
];

function Levels({ net }: { net: UserNetworkView }): ReactNode {
  return <DataGrid<Level> id="referrals.network.levels" label="Network levels" plain rows={net.levels} rowKey={(l) => String(l.depth)} columns={LEVEL_COLUMNS} />;
}

function Totals({ net }: { net: UserNetworkView }): ReactNode {
  if (net.totals.length === 0) return <p>No rewards yet.</p>;
  return <DataGrid<Total> id="referrals.network.totals" label="Reward totals" plain rows={net.totals} rowKey={(t) => t.kind} columns={TOTAL_COLUMNS} />;
}

function InvitedBy({ net }: { net: UserNetworkView }): ReactNode {
  const by = net.invitedBy;
  if (by === null) return <p>No one invited this user.</p>;
  return (
    <p>
      Invited by{' '}
      <Link to={`/referrals/network?user=${encodeURIComponent(by.inviterId)}`} title={by.inviterId}>
        {shortId(by.inviterId)}
      </Link>
      , claim {by.state}.
    </p>
  );
}

/** The user id field. It starts from the user in the URL, so a link to another network fills it. */
function UserPicker({ user, invalid, onPick }: { user: string; invalid: boolean; onPick: (id: string) => void }): ReactNode {
  const [typed, setTyped] = useState(user);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    onPick(typed.trim());
  };
  return (
    <form className="lw-console-toolbar" onSubmit={submit} aria-label="Pick a user">
      <Input label="User id" value={typed} onChange={(e) => setTyped(e.currentTarget.value)} error={invalid ? 'Give the id of a user.' : undefined} />
      <Button type="submit" disabled={typed.trim() === ''}>
        Show network
      </Button>
    </form>
  );
}

/** The tab before a user is picked: the picker above it is the action. */
function NoUser(): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      icon={<Icon name="users" size={24} />}
      title="Pick a user to see the network."
      description="Type the id of a user above, or open a user from the Claims tab."
    />
  );
}

export default function ReferralNetwork(): ReactNode {
  const { client } = useConsole();
  const [params, setParams] = useSearchParams();
  const user = params.get('user') ?? '';
  const valid = UUID.test(user);
  const poll = usePoll((signal) => client.get<UserNetworkView>(`/referrals/network/${encodeURIComponent(user)}`, undefined, signal), null, { key: user, skip: !valid });
  const pick = (id: string): void => {
    const next = new URLSearchParams(params);
    next.set('user', id);
    setParams(next, { replace: false });
  };
  const net = valid ? poll.data : undefined;
  return (
    <>
      <UserPicker key={user} user={user} invalid={user !== '' && !valid} onPick={pick} />
      {user === '' ? <NoUser /> : null}
      {valid && poll.error ? <p className="lw-console-form-error">{poll.error.message}</p> : null}
      {net && net.userId === user.toLowerCase() ? (
        <Card title={`Network of ${shortId(net.userId)}`} description={`${net.levels.length} ${net.levels.length === 1 ? 'level' : 'levels'}.`}>
          <InvitedBy net={net} />
          <Levels net={net} />
          <Totals net={net} />
        </Card>
      ) : null}
    </>
  );
}

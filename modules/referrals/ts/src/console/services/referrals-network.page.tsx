/** @jsxImportSource react */
// The Network tab of the Referrals page: pick a user, then see the rate, the people and the earnings
// of each level of their network, their reward totals, and the claim that brought them in. `?user=` holds
// the user, so a link from the Claims tab opens one network.
import { consolePage, Link, shortId, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Button, Card, Input } from '@launchwrighthq/ui/react';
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

function Levels({ net }: { net: UserNetworkView }): ReactNode {
  return (
    <table className="lw-console-table" aria-label="Network levels">
      <thead>
        <tr>
          <th scope="col">Level</th>
          <th scope="col">Rate</th>
          <th scope="col">People</th>
          <th scope="col">Not confirmed</th>
          <th scope="col">Earned</th>
        </tr>
      </thead>
      <tbody>
        {net.levels.map((l) => (
          <tr key={l.depth}>
            <td>{l.depth}</td>
            <td>{`${(l.rate / 100).toFixed(2)} %`}</td>
            <td>{l.people}</td>
            <td>{l.pending}</td>
            <td>{earnedText(l)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Totals({ net }: { net: UserNetworkView }): ReactNode {
  if (net.totals.length === 0) return <p>No rewards yet.</p>;
  return (
    <table className="lw-console-table" aria-label="Reward totals">
      <thead>
        <tr>
          <th scope="col">Kind</th>
          <th scope="col">Earned</th>
          <th scope="col">Claimed</th>
          <th scope="col">Cancelled</th>
          <th scope="col">To claim</th>
        </tr>
      </thead>
      <tbody>
        {net.totals.map((t) => (
          <tr key={t.kind}>
            <td>{t.kind}</td>
            <td>{t.earned}</td>
            <td>{t.claimed}</td>
            <td>{t.cancelled}</td>
            <td>{t.display}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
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

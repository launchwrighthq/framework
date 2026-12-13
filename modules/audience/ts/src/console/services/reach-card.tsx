/** @jsxImportSource react */
// The Notifications card: the users each channel reaches now, the Telegram bot states and the push
// prompt outcomes. "See who" opens the users page of `auth` with the `reach` or `telegram` filter
// that the audience module adds to it. A row of a module that is off is absent.
import { BarList, type BarRow, Link, useConsole } from '@launchwrighthq/console/react';
import { Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { countText } from './labels.mts';
import { ReadState } from './parts.tsx';
import { useAudienceRead } from './scope.mts';
import type { ReachView } from './wire.mts';

type Channel = keyof ReachView['channels'];
type State = keyof NonNullable<ReachView['telegram']>;

const CHANNELS: ReadonlyArray<{ key: Channel; label: string }> = [
  { key: 'telegram', label: 'Telegram' },
  { key: 'webpush', label: 'Web push' },
  { key: 'email', label: 'Email' },
  { key: 'all-off', label: 'Turned all off' },
];
const STATES: ReadonlyArray<{ key: State; label: string }> = [
  { key: 'started', label: 'Started' },
  { key: 'allowed', label: 'Allowed' },
  { key: 'none', label: 'None' },
];

/** The users page filtered to the users of one row. */
export function seeWhoPath(filter: 'reach' | 'telegram', value: string): string {
  return `/users?${new URLSearchParams({ [filter]: value }).toString()}`;
}

function SeeWho({ filter, value, label }: { filter: 'reach' | 'telegram'; value: string; label: string }): ReactNode {
  return (
    <Link to={seeWhoPath(filter, value)} aria-label={`See who: ${label}`}>
      See who
    </Link>
  );
}

function ReachFigures({ data, seeWho }: { data: ReachView | undefined; seeWho: boolean }): ReactNode {
  if (data === undefined) return <BarList label="Users each channel reaches" rows={[]} loading loadingRows={CHANNELS.length + STATES.length} />;
  // With Telegram on, its three states split every user, so their sum is the base of each share.
  const people = data.telegram === null ? null : data.telegram.started + data.telegram.allowed + data.telegram.none;
  const row = (key: string, label: string, value: number, filter: 'reach' | 'telegram'): BarRow => ({
    key,
    label,
    value,
    share: people === null ? null : people === 0 ? 0 : value / people,
    ...(seeWho ? { trailing: <SeeWho filter={filter} value={key} label={label} /> } : {}),
  });
  const channels = CHANNELS.flatMap((c) => {
    const value = data.channels[c.key];
    return value === undefined ? [] : [row(c.key, c.label, value, 'reach')];
  });
  const telegram = data.telegram;
  return (
    <div className="lw-audience-card-body">
      <BarList label="Users each channel reaches" rows={channels} expanded formatValue={countText} emptyText="No channel is on." />
      {telegram === null ? null : (
        <section aria-label="Telegram bot">
          <h3 className="lw-audience-subhead">Telegram bot</h3>
          <BarList label="Telegram bot states" rows={STATES.map((s) => row(s.key, s.label, telegram[s.key], 'telegram'))} expanded formatValue={countText} />
        </section>
      )}
      {data.prompt === null ? null : (
        <p className="lw-audience-note">{`Push prompt: ${countText(data.prompt.asked)} asked, ${countText(data.prompt.granted)} granted, ${countText(data.prompt.denied)} denied`}</p>
      )}
    </div>
  );
}

export function ReachCard(): ReactNode {
  const { can } = useConsole();
  const read = useAudienceRead<ReachView>('/audience/reach');
  return (
    <Card title="Notifications" hint="The users each channel reaches now. No range: the counts are of this moment." refreshing={read.refreshing}>
      <ReadState read={read}>
        {(data) => <ReachFigures data={data} seeWho={can('users.read')} />}
      </ReadState>
    </Card>
  );
}

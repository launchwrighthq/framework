/** @jsxImportSource react */
// The Sessions tab of the Settings page of the partner console: the devices signed in to this
// console. Each other session signs out from its row; this device signs out from the sidebar
// footer. An operator's Log in as session never shows here.
import { ActionButton, consolePage, DataGrid, type GridColumn, PageHeader, StatePill, TimeCell, useConsole, useConfirm, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { PartnerSessionView } from '../http/session.mts';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/settings/sessions',
  permission: null,
  kinds: ['partner'],
  title: 'Settings',
  description: 'Your language, your time and the devices signed in here.',
  nav: partnerNav('settings', { label: 'Sessions', index: 1 }),
});

export default function PartnerSessions(): ReactNode {
  const { client } = useConsole();
  const confirm = useConfirm();
  const poll = usePoll((signal) => client.get<{ rows: PartnerSessionView[] }>('/sessions', undefined, signal), null);
  const one = useWrite((id: string) => client.post(`/sessions/${id}/sign-out`), {
    done: 'The session is signed out.',
    refusals: { 'partners.session.unknown': 'The session ended already.' },
    onDone: poll.refresh,
    key: (id) => id,
  });
  const others = useWrite(() => client.post<{ ended: number }>('/sessions/sign-out-others'), { done: 'The other sessions are signed out.', onDone: poll.refresh });
  const columns: GridColumn<PartnerSessionView>[] = [
    { key: 'device', label: 'Device', grow: true, render: (s) => s.device ?? 'Unknown device' },
    { key: 'place', label: 'Place', render: (s) => [s.place, s.timezone !== null ? `Time zone: ${s.timezone}` : null].filter(Boolean).join(', ') || 'Unknown' },
    { key: 'lastSeenAt', label: 'Last active', render: (s) => <TimeCell at={s.lastSeenAt} /> },
    { key: 'createdAt', label: 'Signed in', render: (s) => <TimeCell at={s.createdAt} /> },
    {
      key: 'action',
      label: '',
      width: 150,
      render: (s) =>
        s.current ? (
          <StatePill tone="primary">This device</StatePill>
        ) : (
          <Button variant="secondary" onClick={() => void one.run(s.id)} disabled={one.isBusy(s.id)}>
            Sign out
          </Button>
        ),
    },
  ];
  const ask = async (): Promise<void> => {
    if (await confirm({ title: 'Sign out all other sessions?', body: 'This device stays signed in.', confirmLabel: 'Sign out' })) await others.run();
  };
  return (
    <>
      <PageHeader
        description="The devices signed in to this console. A session ends when it stays unused too long."
        actions={
          <ActionButton icon="log-out" variant="secondary" onClick={() => void ask()} disabled={others.busy}>
            Sign out all other sessions
          </ActionButton>
        }
      />
      <DataGrid<PartnerSessionView> id="partners.sessions" label="Sessions" plain rows={poll.data?.rows} error={poll.error} onRetry={poll.refresh} rowKey={(s) => s.id} columns={columns} />
    </>
  );
}

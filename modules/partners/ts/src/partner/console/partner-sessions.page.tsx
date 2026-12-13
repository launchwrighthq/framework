/** @jsxImportSource react */
// The Sessions tab of the Settings page of the partner console: the devices signed in to this
// console. Each other session signs out from its row; this device signs out from the sidebar
// footer. An operator's Log in as session never shows here.
import { consolePage, DataGrid, type GridColumn, useConsole, useConfirm, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Badge, Button, SectionHead } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { PartnerSessionView } from '../http/session.mts';

export const meta = consolePage({
  path: '/settings/sessions',
  permission: null,
  kinds: ['partner'],
  title: 'Settings',
  description: 'Your language, your time and the devices signed in here.',
  section: 'Settings',
  tab: { label: 'Sessions', order: 20 },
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
    { key: 'lastSeenAt', label: 'Last active', kind: 'relative' },
    { key: 'createdAt', label: 'Signed in', kind: 'datetime' },
    {
      key: 'action',
      label: '',
      width: 150,
      render: (s) =>
        s.current ? (
          <Badge tone="primary">This device</Badge>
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
      <SectionHead
        level={2}
        title="Sessions"
        description="The devices signed in to this console. A session ends when it stays unused too long."
        actions={
          <Button variant="secondary" onClick={() => void ask()} disabled={others.busy}>
            Sign out all other sessions
          </Button>
        }
      />
      <DataGrid<PartnerSessionView> id="partners.sessions" label="Sessions" plain rows={poll.data?.rows} error={poll.error} onRetry={poll.refresh} rowKey={(s) => s.id} columns={columns} />
    </>
  );
}

/** @jsxImportSource react */
// The mail outbox page of the console: the rows of the tenant, newest first, with state chips,
// and "Send again" on a failed row for an operator with `mail.send`.
import { consolePage, DataGrid, type GridColumn, Icon, type PillTone, refreshAll, type RowAction, StatePill, TimeCell, useConsole, usePoll, useSearchParams, useWrite } from '@launchwrighthq/console/react';
import { Button, EmptyState } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { OutboxRowView } from '../http/outbox.mts';

export const meta = consolePage({
  path: '/mail',
  permission: 'mail.read',
  nav: { group: 'engage', parent: 'notifications', label: 'console.nav.mail', icon: 'bell', order: 30 },
});

interface OutboxPage {
  rows: OutboxRowView[];
  total: number;
}

const STATES = ['pending', 'sent', 'failed'] as const;
const TONES = { pending: 'info', sent: 'success', failed: 'error' } as const satisfies Record<OutboxRowView['state'], PillTone>;
const STATE_LABELS = { pending: 'Pending', sent: 'Sent', failed: 'Failed' } as const satisfies Record<OutboxRowView['state'], string>;

const COLUMNS: GridColumn<OutboxRowView>[] = [
  { key: 'kind', label: 'Kind', sortable: true },
  { key: 'recipient', label: 'Recipient', grow: true, sortable: true },
  { key: 'state', label: 'State', sortable: true, render: (r) => <StatePill tone={TONES[r.state]}>{STATE_LABELS[r.state]}</StatePill> },
  { key: 'attempts', label: 'Attempts', kind: 'number', sortable: true },
  { key: 'lastError', label: 'Last error' },
  { key: 'createdAt', label: 'Created', sortable: true, render: (r) => <TimeCell at={r.createdAt} /> },
  { key: 'sentAt', label: 'Sent', sortable: true, render: (r) => <TimeCell at={r.sentAt} /> },
];

/** The page with no mail at all: the outbox fills when the app sends its first mail. */
function NoMail(): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      title={
        <>
          <Icon name="mail" size={20} /> The outbox has no mail.
        </>
      }
      description="Each mail of the app waits here until a driver sends it."
      actions={
        <Button variant="secondary" size="sm" onClick={refreshAll}>
          <Icon name="refresh-cw" size={16} />
          Refresh
        </Button>
      }
    />
  );
}

/** The outbox rows. `?state=` asks the server for the rows of one state. */
export default function Mail(): ReactNode {
  const { client, can } = useConsole();
  const [params] = useSearchParams();
  const state = STATES.find((s) => s === params.get('state'));
  const list = usePoll((signal) => client.get<OutboxPage>('/mail/outbox', state === undefined ? undefined : { state }, signal), null, { key: state ?? 'all' });
  const resend = can('mail.send');
  const send = useWrite((row: OutboxRowView) => client.post(`/mail/outbox/${encodeURIComponent(row.id)}/resend`), { onDone: () => list.refresh(), key: (row) => row.id });
  const rowActions = (row: OutboxRowView): RowAction[] =>
    row.state === 'failed'
      ? [
          {
            id: 'resend',
            label: 'Send again',
            disabled: send.isBusy(row.id),
            run: async () => {
              await send.run(row);
            },
          },
        ]
      : [];
  if (state === undefined && list.data?.rows.length === 0) return <NoMail />;
  return (
    <DataGrid<OutboxRowView>
      id="mail.outbox"
      label="Mail outbox"
      rows={list.data?.rows}
      error={list.error}
      onRetry={list.refresh}
      rowKey={(r) => r.id}
      search="mail"
      filters={[{ key: 'state', label: 'State', type: 'chips', options: [{ value: '', label: 'All' }, ...STATES.map((s) => ({ value: s, label: STATE_LABELS[s] }))] }]}
      defaultSort={{ key: 'createdAt', dir: 'desc' }}
      emptyText="The outbox has no mail."
      columns={COLUMNS}
      {...(resend ? { rowActions } : {})}
    />
  );
}

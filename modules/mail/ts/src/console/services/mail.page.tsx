/** @jsxImportSource react */
// The mail outbox page of the console: the rows of the tenant, newest first, with a state filter,
// and "Send again" on a failed row for an operator with `mail.send`.
import { consolePage, DataGrid, type GridColumn, type RowAction, useConsole, usePoll, useSearchParams, useWrite } from '@launchwrighthq/console/react';
import type { StatusTone } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { OutboxRowView } from '../http/outbox.mts';

export const meta = consolePage({
  path: '/mail',
  permission: 'mail.read',
  nav: { group: 'operations', label: 'Mail outbox', icon: 'bell', order: 50 },
});

interface OutboxPage {
  rows: OutboxRowView[];
  total: number;
}

const STATES = ['pending', 'sent', 'failed'] as const;
const TONES = { pending: 'neutral', sent: 'success', failed: 'error' } as const satisfies Record<OutboxRowView['state'], StatusTone>;

const COLUMNS: GridColumn<OutboxRowView>[] = [
  { key: 'kind', label: 'Kind' },
  { key: 'recipient', label: 'Recipient', grow: true },
  { key: 'state', label: 'State', kind: 'status', cell: { tone: (state) => TONES[state as OutboxRowView['state']] } },
  { key: 'attempts', label: 'Attempts', kind: 'number' },
  { key: 'lastError', label: 'Last error' },
  { key: 'createdAt', label: 'Created' },
];

/** The outbox rows. `?state=` shows the rows of one state. */
export default function Mail(): ReactNode {
  const { client, can } = useConsole();
  const [params, setParams] = useSearchParams();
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
  return (
    <>
      <label>
        State{' '}
        <select value={state ?? ''} onChange={(e) => setParams(new URLSearchParams(e.currentTarget.value === '' ? {} : { state: e.currentTarget.value }))}>
          <option value="">All</option>
          {STATES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <p aria-live="polite">{list.data ? `${list.data.total} rows` : ''}</p>
      <DataGrid<OutboxRowView>
        id="mail.outbox"
        label="Mail outbox"
        plain
        rows={list.data?.rows}
        error={list.error}
        onRetry={list.refresh}
        rowKey={(r) => r.id}
        emptyText="The outbox has no mail."
        columns={COLUMNS}
        {...(resend ? { rowActions } : {})}
      />
    </>
  );
}

/** @jsxImportSource react */
// The mail outbox page of the console: the rows of the tenant, newest first, with a state filter,
// and "Send again" on a failed row for an operator with `mail.send`.
import { consolePage, useConsole, usePoll, useSearchParams, useWrite } from '@launchwrighthq/console/react';
import { Badge, Button } from '@launchwrighthq/ui/react';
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
const TONES = { pending: 'neutral', sent: 'success', failed: 'error' } as const;

function ResendButton({ row, onDone }: { row: OutboxRowView; onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const write = useWrite(() => client.post(`/mail/outbox/${encodeURIComponent(row.id)}/resend`), { onDone });
  return (
    <Button onClick={() => void write.run()} disabled={write.busy} aria-label={`Send ${row.id} again`}>
      Send again
    </Button>
  );
}

/** The outbox rows. `?state=` shows the rows of one state. */
export default function Mail(): ReactNode {
  const { client, can } = useConsole();
  const [params, setParams] = useSearchParams();
  const state = STATES.find((s) => s === params.get('state'));
  const list = usePoll((signal) => client.get<OutboxPage>('/mail/outbox', state === undefined ? undefined : { state }, signal), null, { key: state ?? 'all' });
  const resend = can('mail.send');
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
      {list.error ? <p className="lw-console-form-error">{list.error.message}</p> : null}
      <p aria-live="polite">{list.data ? `${list.data.total} rows` : ''}</p>
      <table className="lw-console-table" aria-label="Mail outbox">
        <thead>
          <tr>
            <th scope="col">Kind</th>
            <th scope="col">Recipient</th>
            <th scope="col">State</th>
            <th scope="col">Attempts</th>
            <th scope="col">Last error</th>
            <th scope="col">Created</th>
            {resend ? <th scope="col">Action</th> : null}
          </tr>
        </thead>
        <tbody>
          {(list.data?.rows ?? []).map((r) => (
            <tr key={r.id}>
              <td>{r.kind}</td>
              <td>{r.recipient}</td>
              <td>
                <Badge tone={TONES[r.state]}>{r.state}</Badge>
              </td>
              <td>{r.attempts}</td>
              <td>{r.lastError ?? ''}</td>
              <td>{r.createdAt}</td>
              {resend ? <td>{r.state === 'failed' ? <ResendButton row={r} onDone={() => list.refresh()} /> : null}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

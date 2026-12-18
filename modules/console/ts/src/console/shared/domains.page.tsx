import type { DomainCheckView, DomainView } from '../../services/wire.mts';
import { CopyButton, Dialog, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { DataGrid } from '../../react/services/data-grid.tsx';
import { FormDialog } from '../../react/services/form-dialog.tsx';
import { useZodForm } from '../../react/services/form.tsx';
import { type PillTone, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { consolePage } from '../../react/services/page.mts';
import { ActionButton, PageHeader } from '../../react/services/page-header.tsx';
import { PageEmpty } from './page-empty.tsx';

export const meta = consolePage({
  path: '/domains',
  permission: 'tenancy.domains',
  nav: { group: 'setup', parent: 'settings', label: 'console.nav.domains', icon: 'globe', order: 30 },
});

/** A domain as the page reads it. A write answer can come without its record, so the page never reads one blind. */
export type DomainRow = Omit<DomainView, 'record'> & { record?: DomainView['record'] | null };

export const DOMAIN_STATES: Readonly<Record<DomainView['state'], { label: string; tone: PillTone }>> = {
  pending: { label: 'Waiting for DNS', tone: 'warning' },
  verified: { label: 'Live', tone: 'success' },
  failed: { label: 'Failed', tone: 'error' },
};

const addSchema = z.object({ hostname: z.string().trim().min(3, 'Give a hostname such as app.example.com') });
type Add = z.infer<typeof addSchema>;
const EMPTY: Add = { hostname: '' };

/** The record in one grid line: the type and the name, and a copy button for the value. */
function DnsRecordCell({ record }: { record: DomainRow['record'] }): ReactNode {
  if (!record) return <span className="lw-console-cell-blank">-</span>;
  return (
    <span className="lw-console-cell-copy">
      <code title={record.value}>{`${record.type} ${record.name}`}</code>
      <CopyButton text={record.value} label={`Copy the value of the ${record.type} record`} />
    </span>
  );
}

/** The TXT record of a domain: its type, its name and its value, each with a copy button. */
export function DnsRecord({ record }: { record: DomainRow['record'] }): ReactNode {
  if (!record) return <p className="lw-console-cell-blank">The record shows after the next check.</p>;
  return (
    <dl className="lw-console-dns-record">
      <dt>Type</dt>
      <dd>{record.type}</dd>
      <dt>Name</dt>
      <dd className="lw-console-cell-copy">
        <code>{record.name}</code>
        <CopyButton text={record.name} label={`Copy the name of the ${record.type} record`} />
      </dd>
      <dt>Value</dt>
      <dd className="lw-console-cell-copy">
        <code>{record.value}</code>
        <CopyButton text={record.value} label={`Copy the value of the ${record.type} record`} />
      </dd>
    </dl>
  );
}

function AddDomain({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (domain: DomainRow) => void }): ReactNode {
  const { client } = useConsole();
  const form = useZodForm<Add>(addSchema, EMPTY);
  const add = useWrite((v: Add) => client.post<DomainRow>('/domains', v), {
    onDone: (domain) => {
      form.reset(EMPTY);
      onAdded(domain);
    },
    refusals: { 'tenancy.domain.exists': 'This domain is in the list.', 'tenancy.domain.reserved': 'This domain is reserved.' },
  });
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Add domain"
      description="Then create its TXT record at your DNS provider."
      form={form}
      busy={add.busy}
      submitLabel="Add"
      onSubmit={(v) => add.run(v)}
    >
      <Input label="Hostname" placeholder="app.example.com" value={form.values.hostname} error={form.errors.hostname} onChange={(e) => form.set('hostname', e.target.value)} />
    </FormDialog>
  );
}

/** The custom domains of the tenant: the TXT record of each, the check and the removal. */
export default function Domains(): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<DomainRow[]>('/domains', undefined, signal), null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<DomainRow | null>(null);
  const verify = useWrite((id: string) => client.post<DomainCheckView>(`/domains/${id}/verify`), { done: false, onDone: poll.refresh });
  const remove = useWrite((id: string) => client.post<{ id: string }>(`/domains/${id}/remove`), { onDone: poll.refresh });
  const write = can('tenancy.domains');
  const actions = (d: DomainRow): RowAction[] => [
    {
      id: 'verify',
      label: 'Check now',
      run: async () => {
        await verify.run(d.id);
      },
    },
    {
      id: 'remove',
      label: 'Remove',
      danger: true,
      confirm: { title: `Remove ${d.hostname}?`, body: 'The domain stops serving the console.', danger: true },
      run: async () => {
        await remove.run(d.id);
      },
    },
  ];
  const rows = poll.data;
  const openAdd = (): void => setAdding(true);
  return (
    <>
      <PageHeader primary={{ label: 'Add domain', onClick: openAdd, disabled: !write }} />
      {rows !== undefined && rows.length === 0 && poll.error === null ? (
        <PageEmpty
          icon="globe"
          title="No custom domain yet"
          text="Add a domain, then create its TXT record at your DNS provider."
          action={
            write ? (
              <ActionButton icon="plus" variant="secondary" onClick={openAdd}>
                Add your first domain
              </ActionButton>
            ) : undefined
          }
        />
      ) : (
        <DataGrid<DomainRow>
          id="domains"
          label="Custom domains"
          rows={rows}
          error={poll.error}
          onRetry={poll.refresh}
          rowKey={(d) => d.id}
          search="domains"
          filters={[
            {
              key: 'state',
              label: 'State',
              type: 'chips',
              options: [
                { value: '', label: 'All' },
                { value: 'verified', label: 'Live' },
                { value: 'pending', label: 'Waiting' },
                { value: 'failed', label: 'Failed' },
              ],
            },
          ]}
          defaultSort={{ key: 'createdAt', dir: 'desc' }}
          columns={[
            { key: 'hostname', label: 'Hostname', sortable: true, grow: true, render: (d) => <code>{d.hostname}</code> },
            { key: 'record', label: 'DNS record', minWidth: 280, render: (d) => <DnsRecordCell record={d.record} /> },
            { key: 'state', label: 'State', sortable: true, render: (d) => <StatePill tone={DOMAIN_STATES[d.state].tone}>{DOMAIN_STATES[d.state].label}</StatePill> },
            { key: 'checkedAt', label: 'Checked', sortable: true, render: (d) => <TimeCell at={d.checkedAt} /> },
            { key: 'createdAt', label: 'Added', sortable: true, render: (d) => <TimeCell at={d.createdAt} /> },
          ]}
          {...(write ? { rowActions: actions } : {})}
        />
      )}
      {write ? (
        <AddDomain
          open={adding}
          onClose={() => setAdding(false)}
          onAdded={(domain) => {
            setAdding(false);
            setAdded(domain);
            poll.refresh();
          }}
        />
      ) : null}
      <Dialog
        open={added !== null}
        onClose={() => setAdded(null)}
        title={added ? `Create this record for ${added.hostname}` : ''}
        description="The domain goes live when the record answers the next check."
      >
        {added ? <DnsRecord record={added.record} /> : null}
      </Dialog>
    </>
  );
}

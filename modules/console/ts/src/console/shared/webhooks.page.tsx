import { CopyButton, Dialog, Sheet } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { FormSheet } from '../../react/services/form-dialog.tsx';
import { useZodForm } from '../../react/services/form.tsx';
import { type PillTone, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { consolePage } from '../../react/services/page.mts';
import { PageHeader } from '../../react/services/page-header.tsx';
import { ZodFields } from './zod-fields.tsx';
import '../../react/services/css/cell.css';

export const meta = consolePage({
  path: '/webhooks',
  permission: 'webhooks.read',
  nav: { group: 'platform', parent: 'integrations', label: 'console.nav.webhooks', icon: 'webhook', order: 20 },
});

// Local copies of `EndpointView` and `DeliveryView` of `@launchwrighthq/webhooks/console`: the
// console package does not list `@launchwrighthq/webhooks`, so the page cannot import its types.
interface EndpointView {
  id: string;
  url: string;
  events: string[];
  description: string | null;
  active: boolean;
  failing: boolean;
  consecutiveFailures: number;
  createdAt: string;
}

type DeliveryStatus = 'pending' | 'delivered' | 'failed';

interface DeliveryView {
  id: string;
  eventId: string;
  event: string;
  status: DeliveryStatus;
  attempt: number;
  responseCode: number | null;
  error: string | null;
  createdAt: string;
}

const STATUS_TONE: Record<DeliveryStatus, PillTone> = { pending: 'warning', delivered: 'success', failed: 'error' };
const DESCRIPTION_MAX = 500;

const createSchema = z.object({
  url: z.string().trim().url('Give an https URL'),
  events: z.string().trim().min(1, 'Give at least one event, or *'),
  description: z.string().trim().max(DESCRIPTION_MAX),
});
type CreateEndpoint = z.infer<typeof createSchema>;
const EMPTY: CreateEndpoint = { url: '', events: '*', description: '' };

function AddEndpoint({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (secret: string) => void }): ReactNode {
  const { client } = useConsole();
  const form = useZodForm<CreateEndpoint>(createSchema, EMPTY);
  const write = useWrite(
    (v: CreateEndpoint) =>
      client.post<{ secret: string }>('/webhooks', {
        url: v.url,
        events: v.events
          .split(',')
          .map((e) => e.trim())
          .filter(Boolean),
        ...(v.description ? { description: v.description } : {}),
      }),
    {
      done: false,
      onDone: (created) => {
        form.reset(EMPTY);
        onCreated(created.secret);
      },
      toastErrors: !open,
      refusals: {
        'webhooks.url.invalid': 'The URL is refused. Use a public https address.',
        'webhooks.endpoint.invalid': 'An event is a dotted name such as order.paid, a prefix such as order.*, or *.',
      },
    },
  );
  return (
    <FormSheet open={open} onClose={onClose} title="Add endpoint" description="The endpoint gets a signed POST for each event." form={form} busy={write.busy} error={write.errorText} submitLabel="Add endpoint" onSubmit={(v) => write.run(v)}>
      <ZodFields
        form={form}
        fields={[
          { key: 'url', label: 'URL', kind: 'text', hint: 'A public https address.' },
          { key: 'events', label: 'Events', kind: 'text', info: 'A dotted name such as payments.succeeded, a prefix such as payments.*, or * for every event.', hint: 'Separate the events with commas.' },
          { key: 'description', label: 'Description', kind: 'text', max: DESCRIPTION_MAX },
        ]}
      />
    </FormSheet>
  );
}

function Deliveries({ endpoint, version, onResent }: { endpoint: EndpointView; version: number; onResent: () => void }): ReactNode {
  const { client, can } = useConsole();
  const resend = useWrite((id: string) => client.post(`/webhooks/deliveries/${id}/resend`), {
    onDone: onResent,
    refusals: {
      'webhooks.resend.pending': 'This delivery still has an attempt due.',
      'webhooks.endpoint.inactive': 'Turn the endpoint on before a resend.',
    },
  });
  const actions = (r: DeliveryView): RowAction[] =>
    can('webhooks.write') && r.status !== 'pending'
      ? [
          {
            id: 'resend',
            label: 'Resend',
            confirm: { title: `Resend ${r.event}?`, body: 'The receiver gets the same delivery id and body again.' },
            run: async () => {
              await resend.run(r.id);
            },
          },
        ]
      : [];
  return (
    <EndpointGrid<DeliveryView>
      key={`${endpoint.id}:${version}`}
      id="webhooks.deliveries"
      prefix="d"
      label={`Deliveries of ${endpoint.url}`}
      module="webhooks"
      path={`/webhooks/${endpoint.id}/deliveries`}
      rowKey={(r) => r.id}
      rowActions={actions}
      filters={[
        {
          key: 'status',
          label: 'Status',
          type: 'chips',
          options: [
            { value: '', label: 'All' },
            { value: 'pending', label: 'Pending' },
            { value: 'delivered', label: 'Delivered' },
            { value: 'failed', label: 'Failed' },
          ],
        },
      ]}
      columns={[
        { key: 'event', label: 'Event', render: (r) => <code>{r.event}</code> },
        { key: 'status', label: 'Status', render: (r) => <StatePill tone={STATUS_TONE[r.status]}>{r.status}</StatePill> },
        { key: 'attempt', label: 'Attempts', kind: 'number' },
        { key: 'responseCode', label: 'HTTP', kind: 'number' },
        { key: 'error', label: 'Error' },
        { key: 'createdAt', label: 'Sent', render: (r) => <TimeCell at={r.createdAt} /> },
      ]}
    />
  );
}

/** The state pill of an endpoint: off, failing with its failure count, or on. */
function EndpointState({ endpoint }: { endpoint: EndpointView }): ReactNode {
  if (!endpoint.active) return <StatePill tone="neutral">Off</StatePill>;
  if (endpoint.failing) return <StatePill tone="error">{`Failing (${endpoint.consecutiveFailures})`}</StatePill>;
  return <StatePill tone="success">On</StatePill>;
}

/** The outbound webhook endpoints of the tenant. A row opens its delivery log in a sheet. A new secret shows once. */
export default function Webhooks(): ReactNode {
  const { client, can } = useConsole();
  const [selected, setSelected] = useState<EndpointView | null>(null);
  const [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0);
  const [secret, setSecret] = useState<string | null>(null);
  const refresh = (): void => setVersion((v) => v + 1);
  const remove = useWrite((id: string) => client.post<{ id: string }>(`/webhooks/${id}/delete`), { onDone: refresh });
  const write = can('webhooks.write');
  const actions = (r: EndpointView): RowAction[] => [
    { id: 'deliveries', label: 'Deliveries', run: () => setSelected(r) },
    ...(write
      ? [
          {
            id: 'delete',
            label: 'Delete',
            danger: true,
            confirm: { title: `Delete ${r.url}?`, body: 'The endpoint and its delivery log go away.', danger: true },
            run: async () => {
              await remove.run(r.id);
            },
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader primary={{ label: 'Add endpoint', onClick: () => setCreating(true), disabled: !write }} />
      <EndpointGrid<EndpointView>
        key={version}
        id="webhooks"
        label="Webhook endpoints"
        module="webhooks"
        path="/webhooks"
        rowKey={(r) => r.id}
        onRowClick={setSelected}
        rowActions={actions}
        emptyText="No endpoint yet. Add one to send events to another system."
        columns={[
          { key: 'url', label: 'URL', grow: true, render: (r) => <code>{r.url}</code> },
          { key: 'events', label: 'Events', render: (r) => r.events.join(', ') },
          { key: 'active', label: 'State', render: (r) => <EndpointState endpoint={r} /> },
          { key: 'description', label: 'Description' },
          { key: 'createdAt', label: 'Added', render: (r) => <TimeCell at={r.createdAt} /> },
        ]}
      />
      <Sheet open={selected !== null} onClose={() => setSelected(null)} title={selected ? selected.url : ''} description="The deliveries of the endpoint, newest first." closeLabel="Close" size="xl">
        {selected ? <Deliveries endpoint={selected} version={version} onResent={refresh} /> : null}
      </Sheet>
      {write ? (
        <AddEndpoint
          open={creating}
          onClose={() => setCreating(false)}
          onCreated={(s) => {
            setCreating(false);
            setSecret(s);
            refresh();
          }}
        />
      ) : null}
      <Dialog open={secret !== null} onClose={() => setSecret(null)} title="Copy the signing secret now" description="The console shows it once.">
        <div className="lw-console-cell-copy">
          <pre className="lw-console-json" data-testid="console-new-webhook-secret">
            {secret}
          </pre>
          {secret === null ? null : <CopyButton text={secret} label="Copy the secret" />}
        </div>
      </Dialog>
    </>
  );
}

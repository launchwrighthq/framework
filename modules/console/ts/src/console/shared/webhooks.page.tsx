import { Badge, type BadgeTone, Button, Card, Dialog, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/webhooks',
  permission: 'webhooks.read',
  nav: { group: 'integrations', label: 'console.nav.webhooks', icon: 'link', order: 20 },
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

const STATUS_TONE: Record<DeliveryStatus, BadgeTone> = { pending: 'warning', delivered: 'success', failed: 'error' };

const createSchema = z.object({
  url: z.string().trim().url('Give an https URL'),
  events: z.string().trim().min(1, 'Give at least one event, or *'),
  description: z.string().trim().max(500),
});
type CreateEndpoint = z.infer<typeof createSchema>;

function CreateEndpoint({ onCreated }: { onCreated: (secret: string) => void }): ReactNode {
  const { client } = useConsole();
  const empty: CreateEndpoint = { url: '', events: '*', description: '' };
  const form = useZodForm<CreateEndpoint>(createSchema, empty);
  const write = useWrite(
    (v: CreateEndpoint) =>
      client.post<{ secret: string }>('/webhooks', {
        url: v.url,
        events: v.events.split(',').map((e) => e.trim()).filter(Boolean),
        ...(v.description ? { description: v.description } : {}),
      }),
    {
      done: false,
      onDone: (created) => {
        form.reset(empty);
        onCreated(created.secret);
      },
      refusals: {
        'webhooks.url.invalid': 'The URL is refused. Use a public https address.',
        'webhooks.endpoint.invalid': 'An event is a dotted name such as order.paid, a prefix such as order.*, or *.',
      },
    },
  );
  return (
    <Card title="New endpoint">
      <Form form={form} busy={write.busy} submitLabel="Add endpoint" onSubmit={(v) => write.run(v)}>
        <Input label="URL" value={form.values.url} error={form.errors.url} onChange={(e) => form.set('url', e.target.value)} />
        <Input label="Events (comma separated)" value={form.values.events} error={form.errors.events} onChange={(e) => form.set('events', e.target.value)} />
        <Input label="Description" value={form.values.description} error={form.errors.description} onChange={(e) => form.set('description', e.target.value)} />
      </Form>
    </Card>
  );
}

function Deliveries({ endpoint, version, onResent }: { endpoint: EndpointView; version: number; onResent: () => void }): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const resend = useWrite((id: string) => client.post(`/webhooks/deliveries/${id}/resend`), {
    onDone: onResent,
    refusals: {
      'webhooks.resend.pending': 'This delivery still has an attempt due.',
      'webhooks.endpoint.inactive': 'Turn the endpoint on before a resend.',
    },
  });
  return (
    <EndpointGrid<DeliveryView>
      key={`${endpoint.id}:${version}`}
      id="webhooks.deliveries"
      prefix="d"
      label={`Deliveries of ${endpoint.url}`}
      module="webhooks"
      path={`/webhooks/${endpoint.id}/deliveries`}
      rowKey={(r) => r.id}
      filters={[
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          options: [
            { value: '', label: 'Any status' },
            { value: 'pending', label: 'Pending' },
            { value: 'delivered', label: 'Delivered' },
            { value: 'failed', label: 'Failed' },
          ],
        },
      ]}
      columns={[
        { key: 'event', label: 'Event' },
        { key: 'status', label: 'Status', render: (r) => <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge> },
        { key: 'attempt', label: 'Attempts' },
        { key: 'responseCode', label: 'HTTP' },
        { key: 'error', label: 'Error' },
        { key: 'createdAt', label: 'Created', kind: 'datetime' },
        {
          key: 'resend',
          label: '',
          render: (r) =>
            can('webhooks.write') && r.status !== 'pending' ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  if (await confirm({ title: `Resend ${r.event}?`, body: 'The receiver gets the same delivery id and body again.' })) await resend.run(r.id);
                }}
              >
                Resend
              </Button>
            ) : null,
        },
      ]}
    />
  );
}

/** The outbound webhook endpoints of the tenant. A row shows its delivery log. A new secret shows once. */
export default function Webhooks(): ReactNode {
  const { can } = useConsole();
  const [selected, setSelected] = useState<EndpointView | null>(null);
  const [version, setVersion] = useState(0);
  const [secret, setSecret] = useState<string | null>(null);
  const refresh = (): void => setVersion((v) => v + 1);
  return (
    <>
      <EndpointGrid<EndpointView>
        key={version}
        id="webhooks"
        label="Webhook endpoints"
        module="webhooks"
        path="/webhooks"
        rowKey={(r) => r.id}
        onRowClick={setSelected}
        columns={[
          { key: 'url', label: 'URL' },
          { key: 'events', label: 'Events', render: (r) => r.events.join(', ') },
          {
            key: 'active',
            label: 'State',
            render: (r) =>
              !r.active ? <Badge tone="neutral">off</Badge> : r.failing ? <Badge tone="error">failing</Badge> : <Badge tone="success">on</Badge>,
          },
          { key: 'description', label: 'Description' },
          { key: 'createdAt', label: 'Created', kind: 'datetime' },
        ]}
      />
      {selected ? <Deliveries endpoint={selected} version={version} onResent={refresh} /> : null}
      {can('webhooks.write') ? (
        <CreateEndpoint
          onCreated={(s) => {
            setSecret(s);
            refresh();
          }}
        />
      ) : null}
      <Dialog open={secret !== null} onClose={() => setSecret(null)} title="Copy the signing secret now" description="The console shows it once.">
        <pre className="lw-console-json" data-testid="console-new-webhook-secret">
          {secret}
        </pre>
      </Dialog>
    </>
  );
}

import { Badge, Card, Checkbox, Dialog, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import type { ApiKeyView } from '../../services/wire.mts';
import { useConsole } from '../../react/services/context.tsx';
import { DataGrid } from '../../react/services/data-grid.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/api-keys',
  permission: 'console.keys.read',
  nav: { group: 'integrations', label: 'console.nav.apiKeys', icon: 'key', order: 10 },
});

const createSchema = z.object({
  name: z.string().trim().min(1, 'Give the key a name'),
  scopes: z.array(z.string()).min(1, 'Choose at least one leaf'),
});
type CreateKey = z.infer<typeof createSchema>;

function CreateKey({ onCreated }: { onCreated: (key: string) => void }): ReactNode {
  const { client, me } = useConsole();
  const empty: CreateKey = { name: '', scopes: [] };
  const form = useZodForm<CreateKey>(createSchema, empty);
  const write = useWrite((v: CreateKey) => client.post<{ key: string; record: ApiKeyView }>('/api-keys', v), {
    done: false,
    onDone: (created) => {
      form.reset(empty);
      onCreated(created.key);
    },
    refusals: { 'api.key.not-held': 'A key can only have leaves that you hold.' },
  });
  return (
    <Card title="New API key">
      <Form form={form} busy={write.busy} submitLabel="Create key" onSubmit={(v) => write.run(v)}>
        <Input label="Name" value={form.values.name} error={form.errors.name} onChange={(e) => form.set('name', e.target.value)} />
        <fieldset className="lw-console-leaves">
          <legend>Scopes</legend>
          {me.permissions.map((leaf) => (
            <Checkbox
              key={leaf}
              label={leaf}
              checked={form.values.scopes.includes(leaf)}
              onChange={(e) => form.set('scopes', e.target.checked ? [...form.values.scopes, leaf] : form.values.scopes.filter((s) => s !== leaf))}
            />
          ))}
        </fieldset>
        {form.errors.scopes ? <p className="lw-console-form-error">{form.errors.scopes}</p> : null}
      </Form>
    </Card>
  );
}

/** The API keys of the tenant. A new key shows once; the table keeps its hash only. */
export default function ApiKeys(): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<ApiKeyView[]>('/api-keys', undefined, signal), null);
  const [shown, setShown] = useState<string | null>(null);
  const revoke = useWrite((id: string) => client.post(`/api-keys/${id}/revoke`), { onDone: poll.refresh });
  const revokeAction = (k: ApiKeyView): RowAction[] =>
    k.revokedAt
      ? []
      : [
          {
            id: 'revoke',
            label: 'Revoke',
            danger: true,
            confirm: { title: `Revoke ${k.name}?`, body: 'A call with this key fails at once.', danger: true },
            run: async () => {
              await revoke.run(k.id);
            },
          },
        ];
  return (
    <>
      <DataGrid<ApiKeyView>
        id="api-keys"
        label="API keys"
        plain
        rows={poll.data}
        error={poll.error}
        onRetry={poll.refresh}
        rowKey={(k) => k.id}
        emptyText="The tenant has no API key."
        columns={[
          { key: 'name', label: 'Name', grow: true },
          { key: 'prefix', label: 'Prefix', kind: 'id', render: (k) => <code>{k.prefix}</code> },
          { key: 'scopes', label: 'Scopes', render: (k) => k.scopes.join(', ') },
          { key: 'lastUsedAt', label: 'Last used', render: (k) => k.lastUsedAt ?? 'never' },
          { key: 'state', label: 'State', kind: 'status', render: (k) => (k.revokedAt ? <Badge tone="error">revoked</Badge> : <Badge tone="success">live</Badge>) },
        ]}
        {...(can('console.keys.write') ? { rowActions: revokeAction } : {})}
      />
      {can('console.keys.write') ? (
        <CreateKey
          onCreated={(key) => {
            setShown(key);
            poll.refresh();
          }}
        />
      ) : null}
      <Dialog open={shown !== null} onClose={() => setShown(null)} title="Copy the key now" description="The console shows it once.">
        <pre className="lw-console-json" data-testid="console-new-key">
          {shown}
        </pre>
      </Dialog>
    </>
  );
}

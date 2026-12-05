import { Badge, Button, Card, Checkbox, Dialog, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import type { ApiKeyView } from '../../services/wire.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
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
  const confirm = useConfirm();
  const poll = usePoll((signal) => client.get<ApiKeyView[]>('/api-keys', undefined, signal), null);
  const [shown, setShown] = useState<string | null>(null);
  const revoke = useWrite((id: string) => client.post(`/api-keys/${id}/revoke`), { onDone: poll.refresh });
  return (
    <>
      <table className="lw-console-table" aria-label="API keys">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Prefix</th>
            <th scope="col">Scopes</th>
            <th scope="col">Last used</th>
            <th scope="col">State</th>
            <th scope="col" />
          </tr>
        </thead>
        <tbody>
          {(poll.data ?? []).map((k) => (
            <tr key={k.id}>
              <td>{k.name}</td>
              <td>
                <code>{k.prefix}</code>
              </td>
              <td>{k.scopes.join(', ')}</td>
              <td>{k.lastUsedAt ?? 'never'}</td>
              <td>{k.revokedAt ? <Badge tone="error">revoked</Badge> : <Badge tone="success">live</Badge>}</td>
              <td>
                {can('console.keys.write') && !k.revokedAt ? (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={async () => {
                      if (await confirm({ title: `Revoke ${k.name}?`, body: 'A call with this key fails at once.', danger: true })) await revoke.run(k.id);
                    }}
                  >
                    Revoke
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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

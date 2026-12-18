import { CopyButton, Dialog } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import type { ApiKeyView } from '../../services/wire.mts';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { DataGrid } from '../../react/services/data-grid.tsx';
import { FormSheet } from '../../react/services/form-dialog.tsx';
import { ChipMultiPicker, FormField } from '../../react/services/form-layout.tsx';
import { useZodForm } from '../../react/services/form.tsx';
import { StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { consolePage } from '../../react/services/page.mts';
import { ActionButton, PageHeader } from '../../react/services/page-header.tsx';
import { PageEmpty } from './page-empty.tsx';
import { ZodFields } from './zod-fields.tsx';

export const meta = consolePage({
  path: '/api-keys',
  permission: 'console.keys.read',
  nav: { group: 'platform', parent: 'integrations', label: 'console.nav.apiKeys', icon: 'key-round', order: 10 },
});

const NAME_MAX = 100;
const createSchema = z.object({
  name: z.string().trim().min(1, 'Give the key a name').max(NAME_MAX),
  scopes: z.array(z.string()).min(1, 'Choose at least one leaf'),
});
type CreateKey = z.infer<typeof createSchema>;
const EMPTY: CreateKey = { name: '', scopes: [] };

function CreateKeySheet({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (key: string) => void }): ReactNode {
  const { client, me } = useConsole();
  const form = useZodForm<CreateKey>(createSchema, EMPTY);
  const write = useWrite((v: CreateKey) => client.post<{ key: string; record: ApiKeyView }>('/api-keys', v), {
    done: false,
    onDone: (created) => {
      form.reset(EMPTY);
      onCreated(created.key);
    },
    refusals: { 'api.key.not-held': 'A key can only have leaves that you hold.' },
  });
  return (
    <FormSheet open={open} onClose={onClose} title="New API key" description="A key holds a part of your leaves. The console shows it once." form={form} busy={write.busy} submitLabel="Create key" onSubmit={(v) => write.run(v)}>
      <ZodFields form={form} fields={[{ key: 'name', label: 'Name', kind: 'text', max: NAME_MAX, hint: 'For example the script or the service that holds the key.' }]} />
      <FormField label="Scopes" info="The key can call only the endpoints of these leaves." error={form.errors.scopes}>
        {() => <ChipMultiPicker label="Scopes" options={me.permissions.map((leaf) => ({ value: leaf, label: leaf }))} value={form.values.scopes} onChange={(scopes) => form.set('scopes', scopes)} />}
      </FormField>
    </FormSheet>
  );
}

/** The API keys of the tenant. A new key shows once; the table keeps its hash only. */
export default function ApiKeys(): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<ApiKeyView[]>('/api-keys', undefined, signal), null);
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const revoke = useWrite((id: string) => client.post(`/api-keys/${id}/revoke`), { onDone: poll.refresh });
  const write = can('console.keys.write');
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
  const openCreate = (): void => setCreating(true);
  const rows = poll.data;
  return (
    <>
      <PageHeader primary={{ label: 'Create key', onClick: openCreate, disabled: !write }} />
      {rows !== undefined && rows.length === 0 && poll.error === null ? (
        <PageEmpty
          icon="key-round"
          title="No API key yet"
          text="A key lets a script call the console API with a part of your leaves."
          action={
            write ? (
              <ActionButton icon="plus" variant="secondary" onClick={openCreate}>
                Create the first key
              </ActionButton>
            ) : undefined
          }
        />
      ) : (
        <DataGrid<ApiKeyView>
          id="api-keys"
          label="API keys"
          plain
          rows={rows}
          error={poll.error}
          onRetry={poll.refresh}
          rowKey={(k) => k.id}
          columns={[
            { key: 'name', label: 'Name', grow: true },
            { key: 'prefix', label: 'Prefix', kind: 'id', render: (k) => <code>{k.prefix}</code> },
            { key: 'scopes', label: 'Scopes', render: (k) => k.scopes.join(', ') },
            { key: 'lastUsedAt', label: 'Last used', render: (k) => (k.lastUsedAt ? <TimeCell at={k.lastUsedAt} /> : 'Never') },
            { key: 'state', label: 'State', render: (k) => (k.revokedAt ? <StatePill tone="error">revoked</StatePill> : <StatePill tone="success">live</StatePill>) },
          ]}
          {...(write ? { rowActions: revokeAction } : {})}
        />
      )}
      {write ? (
        <CreateKeySheet
          open={creating}
          onClose={() => setCreating(false)}
          onCreated={(key) => {
            setCreating(false);
            setShown(key);
            poll.refresh();
          }}
        />
      ) : null}
      <Dialog open={shown !== null} onClose={() => setShown(null)} title="Copy the key now" description="The console shows it once.">
        <div className="lw-console-cell-copy">
          <pre className="lw-console-json" data-testid="console-new-key">
            {shown}
          </pre>
          {shown === null ? null : <CopyButton text={shown} label="Copy the key" />}
        </div>
      </Dialog>
    </>
  );
}

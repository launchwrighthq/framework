import type { NewTenantInput, TenantView } from '../../services/wire.mts';
import { Badge, Button, Dialog, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/tenants',
  permission: 'tenancy.read',
  scope: 'platform',
  nav: { group: 'access', label: 'console.nav.tenants', icon: 'list', order: 40 },
});

const createSchema = z.object({
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'Use lower case letters, digits and "-", 1 to 63 characters'),
  name: z.string().trim().min(1, 'Give a name').max(200),
});
const EMPTY: NewTenantInput = { slug: '', name: '' };

function CreateDialog({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const form = useZodForm<NewTenantInput>(createSchema, EMPTY);
  const write = useWrite((v: NewTenantInput) => client.post<TenantView>('/tenants', v), {
    onDone: () => {
      form.reset(EMPTY);
      onClose();
      refreshAll();
    },
    refusals: { 'tenancy.tenant.exists': 'A tenant with this slug exists.', 'tenancy.tenant.slug': 'This is not a tenant slug.' },
  });
  return (
    <Dialog open={open} onClose={onClose} title="Create a tenant">
      <Form form={form} busy={write.busy} submitLabel="Create tenant" onSubmit={(v) => write.run(v)}>
        <Input label="Slug" value={form.values.slug} error={form.errors.slug} onChange={(e) => form.set('slug', e.target.value)} />
        <Input label="Name" value={form.values.name} error={form.errors.name} onChange={(e) => form.set('name', e.target.value)} />
      </Form>
    </Dialog>
  );
}

/** The tenants of the platform. The `tenancy` module adds `GET /v1/console/tenants` and `POST /tenants`. */
export default function Tenants(): ReactNode {
  const { can } = useConsole();
  const [open, setOpen] = useState(false);
  const write = can('tenancy.write');
  return (
    <>
      <EndpointGrid<TenantView>
        id="tenants"
        label="Tenants"
        module="tenancy"
        path="/tenants"
        rowKey={(r) => r.id}
        filters={[{ key: 'q', label: 'Slug or name', type: 'text' }]}
        toolbar={write ? <Button onClick={() => setOpen(true)}>Create a tenant</Button> : null}
        columns={[
          { key: 'slug', label: 'Slug' },
          { key: 'name', label: 'Name' },
          { key: 'status', label: 'Status', render: (r) => <Badge tone={r.status === 'active' ? 'success' : 'error'}>{r.status}</Badge> },
          { key: 'createdAt', label: 'Created', kind: 'datetime' },
        ]}
      />
      {write ? <CreateDialog open={open} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

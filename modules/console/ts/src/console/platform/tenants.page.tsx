import type { NewTenantInput, TenantView } from '../../services/wire.mts';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { FormSheet } from '../../react/services/form-dialog.tsx';
import { useZodForm } from '../../react/services/form.tsx';
import { StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';
import { PageHeader } from '../../react/services/page-header.tsx';
import { ZodFields } from '../shared/zod-fields.tsx';

export const meta = consolePage({
  path: '/tenants',
  permission: 'tenancy.read',
  scope: 'platform',
  nav: { group: 'setup', parent: 'tenants', label: 'console.nav.tenants', icon: 'building-2', order: 10 },
});

const SLUG_MAX = 63;
const NAME_MAX = 200;
const createSchema = z.object({
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'Use lower case letters, digits and "-", 1 to 63 characters'),
  name: z.string().trim().min(1, 'Give a name').max(NAME_MAX),
});
const EMPTY: NewTenantInput = { slug: '', name: '' };

function NewTenant({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const form = useZodForm<NewTenantInput>(createSchema, EMPTY);
  const write = useWrite((v: NewTenantInput) => client.post<TenantView>('/tenants', v), {
    onDone: () => {
      form.reset(EMPTY);
      onClose();
      refreshAll();
    },
    toastErrors: !open,
    refusals: { 'tenancy.tenant.exists': 'A tenant with this slug exists.', 'tenancy.tenant.slug': 'This is not a tenant slug.' },
  });
  return (
    <FormSheet open={open} onClose={onClose} title="New tenant" form={form} busy={write.busy} error={write.errorText} submitLabel="Create tenant" onSubmit={(v) => write.run(v)}>
      <ZodFields
        form={form}
        fields={[
          { key: 'name', label: 'Name', kind: 'text', max: NAME_MAX },
          { key: 'slug', label: 'Slug', kind: 'text', max: SLUG_MAX, info: 'The slug names the tenant in addresses and in the API. It cannot change.' },
        ]}
      />
    </FormSheet>
  );
}

/** The tenants of the platform. The `tenancy` module adds `GET /v1/console/tenants` and `POST /tenants`. */
export default function Tenants(): ReactNode {
  const { can } = useConsole();
  const [open, setOpen] = useState(false);
  const write = can('tenancy.write');
  return (
    <>
      <PageHeader primary={{ label: 'New tenant', onClick: () => setOpen(true), disabled: !write }} />
      <EndpointGrid<TenantView>
        id="tenants"
        label="Tenants"
        module="tenancy"
        path="/tenants"
        rowKey={(r) => r.id}
        search="tenants"
        columns={[
          { key: 'name', label: 'Name', grow: true },
          { key: 'slug', label: 'Slug', render: (r) => <code>{r.slug}</code> },
          { key: 'status', label: 'Status', render: (r) => <StatePill tone={r.status === 'active' ? 'success' : 'error'}>{r.status}</StatePill> },
          { key: 'createdAt', label: 'Created', render: (r) => <TimeCell at={r.createdAt} /> },
        ]}
      />
      {write ? <NewTenant open={open} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

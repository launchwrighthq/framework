import { Input, Select, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import type { AdminView, RoleList } from '../../services/wire.mts';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, usePoll, useWrite } from '../../react/services/data.mts';
import { DataGrid, type GridQuery } from '../../react/services/data-grid.tsx';
import { gridQuery } from '../../react/services/endpoint-grid.tsx';
import { FormSheet } from '../../react/services/form-dialog.tsx';
import { useZodForm } from '../../react/services/form.tsx';
import { StatePill } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { consolePage } from '../../react/services/page.mts';
import { PageHeader } from '../../react/services/page-header.tsx';
import { ActorCell } from './actor-cell.tsx';
import { canReadPeople, type Person, withPeople } from './people.mts';

export const meta = consolePage({
  path: '/admins',
  permission: 'roles.read',
  nav: { group: 'setup', parent: 'admins', label: 'console.nav.operators', icon: 'shield-check', order: 10 },
});

const assignSchema = z.object({
  userId: z.string().trim().min(1, 'Give the user id'),
  roleId: z.string().uuid('Choose a role'),
  global: z.boolean(),
});
type Assign = z.infer<typeof assignSchema>;
const EMPTY: Assign = { userId: '', roleId: '', global: false };

/** An admin row with the person that `auth` knows for the user id. */
type AdminRow = AdminView & { person: Person | null };

function AddOperator({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const roles = usePoll((signal) => client.get<RoleList>('/roles', undefined, signal), null);
  const form = useZodForm<Assign>(assignSchema, EMPTY);
  const write = useWrite((v: Assign) => client.post('/admins/assign', v), {
    onDone: () => {
      form.reset(EMPTY);
      onClose();
      refreshAll();
    },
    toastErrors: !open,
    refusals: { 'rbac.assign.not-held': 'You can only give a role whose leaves you hold.' },
  });
  return (
    <FormSheet open={open} onClose={onClose} title="Add operator" description="Give a user a role in this tenant." form={form} busy={write.busy} error={write.errorText} submitLabel="Add operator" onSubmit={(v) => write.run(v)}>
      <Input label="User id" value={form.values.userId} error={form.errors.userId} onChange={(e) => form.set('userId', e.target.value)} />
      <Select
        label="Role"
        placeholder="Choose a role"
        value={form.values.roleId}
        options={(roles.data?.rows ?? []).map((r) => ({ value: r.id, label: r.label }))}
        onChange={(e) => form.set('roleId', e.target.value)}
      />
      {form.errors.roleId ? (
        <p className="lw-console-form-error" role="alert">
          {form.errors.roleId}
        </p>
      ) : null}
      <Toggle label="In every tenant (global role only)" checked={form.values.global} onChange={(on) => form.set('global', on)} />
    </FormSheet>
  );
}

/** The users that hold a role in the tenant. An operator with `roles.assign` gives and takes roles. */
export default function Admins(): ReactNode {
  const { client, can, me } = useConsole();
  const [open, setOpen] = useState(false);
  const unassign = useWrite((userId: string, roleId: string, global: boolean) => client.post('/admins/unassign', { userId, roleId, global }), { onDone: refreshAll });
  const assign = can('roles.assign');
  const people = canReadPeople(me.modules, can);
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const page = await client.get<{ rows: AdminView[]; total: number }>('/admins', gridQuery(q), signal);
    return { rows: await withPeople(client, page.rows, (r) => r.userId, { read: people, signal }), total: page.total };
  };
  const actions = (r: AdminRow): RowAction[] =>
    r.roles.map((role) => ({
      id: `take-${role.id}-${role.global ? 'global' : 'tenant'}`,
      label: `Take ${role.label}`,
      danger: true,
      confirm: { title: `Take ${role.label} from ${r.person?.name ?? r.userId}?`, danger: true },
      run: async () => {
        await unassign.run(r.userId, role.id, role.global);
      },
    }));
  return (
    <>
      <PageHeader primary={{ label: 'Add operator', onClick: () => setOpen(true), disabled: !assign }} />
      <DataGrid<AdminRow>
        id="admins"
        label="Operators"
        source={source}
        rowKey={(r) => r.userId}
        search="operators"
        columns={[
          { key: 'userId', label: 'Operator', grow: true, minWidth: 240, render: (r) => <ActorCell id={r.userId} person={r.person} /> },
          {
            key: 'roles',
            label: 'Role',
            render: (r) => (
              <span className="lw-console-pills">
                {r.roles.map((role) => (
                  <StatePill key={`${role.id}:${role.global}`} tone={role.global ? 'primary' : 'neutral'}>
                    {role.label}
                  </StatePill>
                ))}
              </span>
            ),
          },
          { key: 'scope', label: 'Scope', render: (r) => (r.roles.some((role) => role.global) ? 'Every tenant' : 'This tenant') },
        ]}
        {...(assign ? { rowActions: actions } : {})}
      />
      {assign ? <AddOperator open={open} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

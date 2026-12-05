import { Badge, Button, Checkbox, Dialog, Input, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import type { AdminView, RoleList } from '../../services/wire.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, usePoll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/admins',
  permission: 'roles.read',
  nav: { group: 'access', label: 'console.nav.admins', icon: 'shield', order: 10 },
});

const assignSchema = z.object({
  userId: z.string().trim().min(1, 'Give the user id'),
  roleId: z.string().uuid('Choose a role'),
  global: z.boolean(),
});
type Assign = z.infer<typeof assignSchema>;

function AssignDialog({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const roles = usePoll((signal) => client.get<RoleList>('/roles', undefined, signal), null);
  const form = useZodForm<Assign>(assignSchema, { userId: '', roleId: '', global: false });
  const write = useWrite((v: Assign) => client.post('/admins/assign', v), {
    onDone: () => {
      form.reset({ userId: '', roleId: '', global: false });
      onClose();
      refreshAll();
    },
    refusals: { 'rbac.assign.not-held': 'You can only give a role whose leaves you hold.' },
  });
  return (
    <Dialog open={open} onClose={onClose} title="Give a role">
      <Form form={form} busy={write.busy} submitLabel="Give role" onSubmit={(v) => write.run(v)}>
        <Input label="User id" value={form.values.userId} error={form.errors.userId} onChange={(e) => form.set('userId', e.target.value)} />
        <Select
          label="Role"
          placeholder="Choose a role"
          value={form.values.roleId}
          options={(roles.data?.rows ?? []).map((r) => ({ value: r.id, label: `${r.label} (${r.slug})` }))}
          onChange={(e) => form.set('roleId', e.target.value)}
        />
        {form.errors.roleId ? <p className="lw-console-form-error">{form.errors.roleId}</p> : null}
        <Checkbox label="In every tenant (global role only)" checked={form.values.global} onChange={(e) => form.set('global', e.target.checked)} />
      </Form>
    </Dialog>
  );
}

/** The users that hold a role in the tenant. An operator with `roles.assign` gives and takes roles. */
export default function Admins(): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const unassign = useWrite((userId: string, roleId: string, global: boolean) => client.post('/admins/unassign', { userId, roleId, global }), { onDone: refreshAll });
  const assign = can('roles.assign');
  return (
    <>
      <EndpointGrid<AdminView>
        id="admins"
        label="Admins"
        module="rbac"
        path="/admins"
        rowKey={(r) => r.userId}
        filters={[{ key: 'q', label: 'User id', type: 'text' }]}
        toolbar={assign ? <Button onClick={() => setOpen(true)}>Give a role</Button> : null}
        columns={[
          { key: 'userId', label: 'User' },
          {
            key: 'roles',
            label: 'Roles',
            render: (r) =>
              r.roles.map((role) => (
                <Badge key={`${role.id}:${role.global}`} tone={role.global ? 'primary' : 'neutral'}>
                  {role.label}
                  {assign ? (
                    <button
                      type="button"
                      className="lw-console-chip-remove"
                      aria-label={`Take ${role.label} from ${r.userId}`}
                      onClick={async () => {
                        if (await confirm({ title: `Take ${role.label} from ${r.userId}?`, danger: true })) await unassign.run(r.userId, role.id, role.global);
                      }}
                    >
                      ×
                    </button>
                  ) : null}
                </Badge>
              )),
          },
        ]}
      />
      {assign ? <AssignDialog open={open} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

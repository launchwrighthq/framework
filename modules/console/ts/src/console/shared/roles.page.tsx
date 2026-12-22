import { Button, Input, Sheet } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import type { AdminView, RoleList, RoleView } from '../../services/wire.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { DataGrid } from '../../react/services/data-grid.tsx';
import { FormDialog } from '../../react/services/form-dialog.tsx';
import { ChipMultiPicker, ChipPicker, FormField } from '../../react/services/form-layout.tsx';
import { useZodForm } from '../../react/services/form.tsx';
import { CellLines, StatePill } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { useUnsavedChanges } from '../../react/services/leave-guard.tsx';
import { consolePage } from '../../react/services/page.mts';
import { PageHeader } from '../../react/services/page-header.tsx';
import '../../react/services/css/form.css';

export const meta = consolePage({
  path: '/roles',
  permission: 'roles.read',
  nav: { group: 'setup', parent: 'admins', label: 'console.nav.roles', icon: 'key', order: 20 },
});

/** Leaves grouped by area: `roles.read` is in `roles`, `telegram.bots.read` in `telegram.bots`. */
export function byArea(leaves: readonly string[]): Array<[string, string[]]> {
  const out = new Map<string, string[]>();
  for (const leaf of leaves) {
    const area = leaf.slice(0, leaf.lastIndexOf('.'));
    out.set(area, [...(out.get(area) ?? []), leaf]);
  }
  return [...out.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
}

/** The operators per role id, from one page of the admins list. */
export function operatorsPerRole(admins: readonly AdminView[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const admin of admins) for (const role of new Set(admin.roles.map((r) => r.id))) out.set(role, (out.get(role) ?? 0) + 1);
  return out;
}

/** The leaf editor of one role in a sheet: one chip group per area, then delete, undo and save. */
function LeafEditor({ role, catalogue, onClose, onSaved }: { role: RoleView; catalogue: string[]; onClose: () => void; onSaved: () => void }): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const [held, setHeld] = useState(() => new Set(role.permissions));
  useEffect(() => setHeld(new Set(role.permissions)), [role]);
  const added = [...held].filter((p) => !role.permissions.includes(p));
  const removed = role.permissions.filter((p) => !held.has(p));
  const dirty = added.length + removed.length > 0;
  const editable = can('roles.write') && !role.owner;
  useUnsavedChanges(dirty);
  const save = useWrite(
    async () => {
      if (added.length > 0) await client.post(`/roles/${role.id}/grant`, { permissions: added });
      if (removed.length > 0) await client.post(`/roles/${role.id}/revoke`, { permissions: removed });
    },
    { onDone: onSaved, refusals: { 'rbac.grant.not-held': 'You can only grant leaves that you hold.', 'rbac.revoke.not-held': 'You can only revoke leaves that you hold.' } },
  );
  const remove = useWrite((force: boolean) => client.post(`/roles/${role.id}/delete`, { force }), {
    onDone: () => {
      onClose();
      onSaved();
    },
    refusals: {
      'rbac.role.assigned': 'Users still hold this role. Take it back first, or delete with force.',
      'rbac.delete.not-held': 'You can only delete a role whose leaves you hold.',
    },
  });
  const askDelete = async (): Promise<void> => {
    if (await confirm({ title: `Delete role ${role.label}?`, body: 'Users that hold the role lose it.', danger: true })) await remove.run(true);
  };
  return (
    <Sheet open onClose={onClose} title={role.label} description={role.owner ? 'The owner holds every leaf.' : `${role.slug}, ${held.size} of ${catalogue.length} leaves`} closeLabel="Close" className="lw-console-form-sheet">
      <div className="lw-console-leaf-areas">
        {byArea(catalogue).map(([area, leaves]) => (
          <div key={area} className="lw-console-leaf-area">
            <h3>{area}</h3>
            {editable ? (
              <ChipMultiPicker
                label={area}
                options={leaves.map((leaf) => ({ value: leaf, label: leaf.slice(area.length + 1) }))}
                value={leaves.filter((leaf) => held.has(leaf))}
                onChange={(on) => setHeld(new Set([...[...held].filter((leaf) => !leaves.includes(leaf)), ...on]))}
              />
            ) : (
              <span className="lw-console-pills">
                {leaves
                  .filter((leaf) => role.owner || held.has(leaf))
                  .map((leaf) => (
                    <StatePill key={leaf} tone="neutral">
                      {leaf.slice(area.length + 1)}
                    </StatePill>
                  ))}
              </span>
            )}
          </div>
        ))}
      </div>
      {editable ? (
        <div className="lw-console-overlay-actions lw-console-actions">
          <Button variant="danger" loading={remove.busy} onClick={() => void askDelete()}>
            Delete role
          </Button>
          <Button variant="ghost" disabled={!dirty} onClick={() => setHeld(new Set(role.permissions))}>
            Undo
          </Button>
          <Button disabled={!dirty} loading={save.busy} onClick={() => void save.run()}>
            Save permissions
          </Button>
        </div>
      ) : null}
    </Sheet>
  );
}

const createSchema = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/, 'A lower case letter, then 1 to 31 letters, digits or "-"'),
  label: z.string().trim().min(1, 'Give a label'),
  scope: z.enum(['tenant', 'global']),
});
type CreateRole = z.infer<typeof createSchema>;
const EMPTY: CreateRole = { slug: '', label: '', scope: 'tenant' };

function CreateRoleDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const form = useZodForm<CreateRole>(createSchema, EMPTY);
  const write = useWrite((v: CreateRole) => client.post<RoleView>('/roles', v), {
    onDone: () => {
      form.reset(EMPTY);
      onClose();
      onDone();
    },
    refusals: { 'rbac.role.exists': 'A role with this slug exists.' },
  });
  return (
    <FormDialog open={open} onClose={onClose} title="New role" description="Give it leaves after you create it." form={form} busy={write.busy} submitLabel="Create role" onSubmit={(v) => write.run(v)}>
      <Input label="Label" value={form.values.label} error={form.errors.label} onChange={(e) => form.set('label', e.target.value)} />
      <Input label="Slug" value={form.values.slug} error={form.errors.slug} onChange={(e) => form.set('slug', e.target.value)} />
      <FormField label="Scope" info="A role of every tenant needs a global role of your own.">
        {() => (
          <ChipPicker
            label="Scope"
            options={[
              { value: 'tenant', label: 'This tenant' },
              { value: 'global', label: 'Every tenant' },
            ]}
            value={form.values.scope}
            onChange={(scope) => form.set('scope', scope as CreateRole['scope'])}
          />
        )}
      </FormField>
    </FormDialog>
  );
}

/** The roles of the tenant with their leaf and operator counts. A row opens the leaf editor. */
export default function Roles(): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<RoleList>('/roles', undefined, signal), null);
  const admins = usePoll((signal) => client.get<{ rows: AdminView[] }>('/admins', { page: 1, pageSize: 100 }, signal), null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const rows = poll.data?.rows;
  const catalogue = poll.data?.catalogue ?? [];
  const role = useMemo(() => rows?.find((r) => r.id === chosen), [rows, chosen]);
  const holders = useMemo(() => operatorsPerRole(admins.data?.rows ?? []), [admins.data]);
  const refresh = (): void => {
    poll.refresh();
    admins.refresh();
  };
  const actions = (r: RoleView): RowAction[] => [{ id: 'edit', label: can('roles.write') && !r.owner ? 'Edit permissions' : 'See permissions', run: () => setChosen(r.id) }];
  return (
    <>
      <PageHeader primary={{ label: 'New role', onClick: () => setCreating(true), disabled: !can('roles.write') }} />
      <DataGrid<RoleView>
        id="roles"
        label="Roles"
        rows={rows}
        error={poll.error}
        onRetry={poll.refresh}
        rowKey={(r) => r.id}
        onRowClick={(r) => setChosen(r.id)}
        rowActions={actions}
        search="roles"
        columns={[
          { key: 'label', label: 'Role', grow: true, sortable: true, render: (r) => <CellLines lines={[r.label, r.slug]} /> },
          { key: 'permissions', label: 'Permissions', render: (r) => (r.owner ? 'Every leaf' : `${r.permissions.length} of ${catalogue.length}`) },
          { key: 'operators', label: 'Operators', kind: 'number', render: (r) => holders.get(r.id) ?? 0 },
          { key: 'scope', label: 'Scope', render: (r) => <StatePill tone={r.tenantId === null ? 'primary' : 'neutral'}>{r.tenantId === null ? 'Every tenant' : 'This tenant'}</StatePill> },
        ]}
      />
      {role ? <LeafEditor role={role} catalogue={catalogue} onClose={() => setChosen(null)} onSaved={refresh} /> : null}
      {can('roles.write') ? <CreateRoleDialog open={creating} onClose={() => setCreating(false)} onDone={refresh} /> : null}
    </>
  );
}

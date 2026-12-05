import { Badge, Button, Card, Checkbox, Input, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import type { RoleList, RoleView } from '../../services/wire.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { useUnsavedChanges } from '../../react/services/leave-guard.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/roles',
  permission: 'roles.read',
  nav: { group: 'access', label: 'console.nav.roles', icon: 'key', order: 20 },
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

function Grid({ role, catalogue, onSaved }: { role: RoleView; catalogue: string[]; onSaved: () => void }): ReactNode {
  const { client, can } = useConsole();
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
  const confirm = useConfirm();
  const remove = useWrite((force: boolean) => client.post(`/roles/${role.id}/delete`, { force }), {
    onDone: onSaved,
    refusals: {
      'rbac.role.assigned': 'Users still hold this role. Take it back first, or delete with force.',
      'rbac.delete.not-held': 'You can only delete a role whose leaves you hold.',
    },
  });
  const askDelete = async (): Promise<void> => {
    if (await confirm({ title: `Delete role ${role.label}?`, body: 'Users that hold the role lose it.', danger: true })) await remove.run(true);
  };
  return (
    <Card title={`${role.label} (${role.slug})`}>
      {role.owner ? <p>The owner holds every leaf.</p> : null}
      <div className="lw-console-leaf-grid">
        {byArea(catalogue).map(([area, leaves]) => (
          <fieldset key={area} className="lw-console-leaves">
            <legend>{area}</legend>
            {leaves.map((leaf) => (
              <Checkbox
                key={leaf}
                label={leaf.slice(area.length + 1)}
                aria-label={leaf}
                checked={role.owner || held.has(leaf)}
                disabled={!editable}
                onChange={(e) => {
                  const next = new Set(held);
                  if (e.target.checked) next.add(leaf);
                  else next.delete(leaf);
                  setHeld(next);
                }}
              />
            ))}
          </fieldset>
        ))}
      </div>
      {editable ? (
        <div className="lw-console-actions">
          <Button variant="danger" loading={remove.busy} onClick={() => void askDelete()}>
            Delete role
          </Button>
          <Button variant="ghost" disabled={!dirty} onClick={() => setHeld(new Set(role.permissions))}>
            Undo
          </Button>
          <Button disabled={!dirty} loading={save.busy} onClick={() => void save.run()}>
            Save leaves
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

const createSchema = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/, 'A lower case letter, then 1 to 31 letters, digits or "-"'),
  label: z.string().trim().min(1, 'Give a label'),
  scope: z.enum(['tenant', 'global']),
});
type CreateRole = z.infer<typeof createSchema>;

function CreateRoleForm({ onDone }: { onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const empty: CreateRole = { slug: '', label: '', scope: 'tenant' };
  const form = useZodForm<CreateRole>(createSchema, empty);
  const write = useWrite((v: CreateRole) => client.post<RoleView>('/roles', v), {
    onDone: () => {
      form.reset(empty);
      onDone();
    },
    refusals: { 'rbac.role.exists': 'A role with this slug exists.' },
  });
  return (
    <Card title="New role">
      <Form form={form} busy={write.busy} submitLabel="Create role" onSubmit={(v) => write.run(v)}>
        <Input label="Slug" value={form.values.slug} error={form.errors.slug} onChange={(e) => form.set('slug', e.target.value)} />
        <Input label="Label" value={form.values.label} error={form.errors.label} onChange={(e) => form.set('label', e.target.value)} />
        <Select
          label="Scope"
          value={form.values.scope}
          options={[
            { value: 'tenant', label: 'This tenant' },
            { value: 'global', label: 'Every tenant' },
          ]}
          onChange={(e) => form.set('scope', e.target.value as CreateRole['scope'])}
        />
      </Form>
    </Card>
  );
}

/** Roles of the tenant and their leaves. The columns of the grid come from the permission registry. */
export default function Roles(): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<RoleList>('/roles', undefined, signal), null);
  const [chosen, setChosen] = useState<string | null>(null);
  const rows = poll.data?.rows ?? [];
  const role = useMemo(() => rows.find((r) => r.id === chosen) ?? rows[0], [rows, chosen]);
  return (
    <>
      <ul className="lw-console-role-list" aria-label="Roles">
        {rows.map((r) => (
          <li key={r.id}>
            <Button variant={r.id === role?.id ? 'secondary' : 'ghost'} aria-pressed={r.id === role?.id} onClick={() => setChosen(r.id)}>
              {r.label}
            </Button>{' '}
            <Badge>{r.tenantId === null ? 'global' : 'tenant'}</Badge> <Badge>{r.permissions.length}</Badge>
          </li>
        ))}
      </ul>
      {role ? <Grid role={role} catalogue={poll.data?.catalogue ?? []} onSaved={poll.refresh} /> : null}
      {can('roles.write') ? <CreateRoleForm onDone={poll.refresh} /> : null}
    </>
  );
}

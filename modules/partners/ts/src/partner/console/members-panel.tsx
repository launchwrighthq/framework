/** @jsxImportSource react */
// The Members page of a partner: the owner first with every leaf, then each member with its leaves.
// Add, edit and remove grant only leaves that the viewer holds; the server refuses the rest too.
// The operator console shows the same panel through the twin routes of one partner.
import { DataGrid, type GridColumn, PersonCell, type RowAction, shortId, StatePill, TimeCell, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Badge, Button, CopyButton, Dialog, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { AddedMemberView, RosterRowView, RosterView } from '../http/members.mts';
import { LeafGrid } from './leaf-grid.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';

const REFUSALS = {
  'partners.account.unknown': 'No active account with that id, email or Telegram id. Ask the person to sign in once, then try again.',
  'partners.account.invalid': 'Send a user id, an email or a numeric Telegram id.',
  'partners.account.handle': 'Send the user id, the email or the numeric Telegram id: a username is known to the bot only.',
  'partners.owner.taken': 'This account owns a partner. One person belongs to one partner.',
  'partners.member.taken': 'This account is a member of a partner already. One person belongs to one partner.',
  'partners.leaf.not_grantable': 'You can grant only the permissions you hold.',
  'partners.member.empty': 'Tick at least one permission.',
};

const who = (r: RosterRowView): string => r.name ?? r.email ?? shortId(r.userId);

function Chips({ row, all }: { row: RosterRowView; all: number }): ReactNode {
  if (row.owner || row.permissions.length === all) return <Badge>All</Badge>;
  return (
    <span className="lw-partners-chips">
      {row.permissions.map((p) => (
        <Badge key={p}>{p}</Badge>
      ))}
    </span>
  );
}

function columns(all: number): GridColumn<RosterRowView>[] {
  return [
    {
      key: 'account',
      label: 'Account',
      grow: true,
      render: (r) => (
        <span className="lw-partners-head-actions">
          <PersonCell name={who(r)} handle={r.name === null ? null : r.email} />
          {r.owner ? <StatePill tone="primary">Owner</StatePill> : null}
        </span>
      ),
    },
    { key: 'addedAt', label: 'Added', render: (r) => <TimeCell at={r.addedAt} /> },
    { key: 'permissions', label: 'Permissions', render: (r) => <Chips row={r} all={all} /> },
    { key: 'lastSeenAt', label: 'Last seen', render: (r) => <TimeCell at={r.lastSeenAt} /> },
  ];
}

interface MemberDialogProps {
  roster: RosterView;
  /** The row to edit, or undefined to add a member. */
  editing?: RosterRowView;
  onClose: () => void;
  onDone: () => void;
}

/** Add a member, or change the leaves of one. Adding shows the one-time sign-in link of the new member. */
function MemberDialog({ roster, editing, onClose, onDone }: MemberDialogProps): ReactNode {
  const { client } = useConsole();
  const { path } = usePartnerScope();
  const [account, setAccount] = useState('');
  const [leaves, setLeaves] = useState<Set<string>>(() => new Set(editing?.permissions ?? []));
  const [added, setAdded] = useState<AddedMemberView | null>(null);
  const had = new Set(editing?.permissions ?? []);
  const grantable = new Set([...roster.held, ...had]);
  const write = useWrite(
    (): Promise<AddedMemberView | RosterRowView> =>
      editing === undefined
        ? client.post<AddedMemberView>(path('/members'), { account: account.trim(), permissions: [...leaves] })
        : client.put<RosterRowView>(path(`/members/${editing.id}`), { permissions: [...leaves] }),
    {
      refusals: REFUSALS,
      done: editing === undefined ? 'The member is added.' : 'The permissions are saved.',
      onDone: (out) => {
        onDone();
        if (editing === undefined) setAdded(out as AddedMemberView);
        else onClose();
      },
    },
  );
  if (added !== null) {
    return (
      <Dialog open onClose={onClose} title="Member added" description="Send this link to the new member. It signs in once, then the member opens the console from the bot or the app.">
        {added.loginUrl === null ? (
          <p>The partner console has no address here, so there is no sign-in link.</p>
        ) : (
          <>
            <code className="lw-partners-link">{added.loginUrl}</code>
            <p>Signs in once, until {new Date(added.expiresAt).toLocaleString()}.</p>
            <CopyButton text={added.loginUrl} label="Copy link" />
          </>
        )}
        <Button onClick={onClose}>Done</Button>
      </Dialog>
    );
  }
  const ready = leaves.size > 0 && (editing !== undefined || account.trim() !== '');
  return (
    <Dialog open onClose={onClose} title={editing === undefined ? 'Add member' : `Permissions of ${who(editing)}`} description="They open only the pages of the permissions that you tick.">
      {editing === undefined ? <Input label="Account" hint="A user id, an email or a numeric Telegram id." value={account} onChange={(e) => setAccount(e.currentTarget.value)} /> : null}
      <p className="lw-partners-hint">You can grant only the permissions you hold.</p>
      <LeafGrid leaves={roster.leaves} grantable={grantable} value={leaves} onChange={setLeaves} />
      {write.error ? <p className="lw-console-form-error">{write.error.message}</p> : null}
      <div className="lw-console-actions lw-partners-dialog-actions">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void write.run()} disabled={!ready || write.busy}>
          {editing === undefined ? 'Add' : 'Save'}
        </Button>
      </div>
    </Dialog>
  );
}

/** The Members page body. `level` 2 makes it a section of an operator tab. */
export function MembersPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client, can } = useConsole();
  const { path, canWrite, operator } = usePartnerScope();
  const poll = usePoll((signal) => client.get<RosterView>(path('/members'), undefined, signal), null);
  const [dialog, setDialog] = useState<{ editing?: RosterRowView } | null>(null);
  const remove = useWrite((row: RosterRowView) => client.request('DELETE', path(`/members/${row.id}`)), { done: 'The member is removed.', onDone: poll.refresh });
  const roster = poll.data;
  const writer = canWrite('members.write');
  // The link of a new member signs in to the partner, so an operator needs the leaf of Log in as.
  const grants = writer && (!operator || can('partners.login_as'));
  const actions = (row: RosterRowView): readonly RowAction[] =>
    row.owner || !writer
      ? []
      : [
          ...(grants ? [{ id: 'edit', label: 'Edit permissions', run: () => setDialog({ editing: row }) }] : []),
          {
            id: 'remove',
            label: 'Remove',
            danger: true,
            confirm: { title: `Remove ${who(row)}?`, body: 'They lose this console at once, on every device.', confirmLabel: 'Remove', danger: true },
            run: () => void remove.run(row),
          },
        ];
  return (
    <>
      <PanelHead
        level={level}
        title="Members"
        description="Who opens this console, and what each person can do."
        {...(grants && roster ? { primary: { label: 'Add member', onClick: () => setDialog({}), disabled: roster.held.length === 0 } } : {})}
      />
      <DataGrid<RosterRowView>
        id="partners.members"
        label="Members"
        plain
        rows={roster?.rows}
        error={poll.error}
        onRetry={poll.refresh}
        rowKey={(r) => r.id}
        columns={columns(roster?.leaves.length ?? 0)}
        rowActions={actions}
      />
      {dialog !== null && roster ? (
        <MemberDialog roster={roster} {...(dialog.editing !== undefined ? { editing: dialog.editing } : {})} onClose={() => setDialog(null)} onDone={poll.refresh} />
      ) : null}
    </>
  );
}

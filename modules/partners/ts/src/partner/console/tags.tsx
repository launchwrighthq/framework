/** @jsxImportSource react */
// The tags of the partner pages: the tag cell of a row with its editor (pick, search, create), the
// Manage tags dialog with the count of each kind and delete, and the Tags filter of a grid. Links,
// integrations and campaigns read one vocabulary.
import { type Poll, useConfirm, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Badge, Button, Checkbox, Dialog, Input, Popover, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { usePartnerScope } from './scope.tsx';

export interface TagRef {
  id: string;
  name: string;
}

export interface TagView extends TagRef {
  counts: { links: number; integrations: number; campaigns: number };
}

/** The kinds that a row editor writes. */
export type TagKind = 'links' | 'integrations' | 'campaigns';

const TAG_REFUSALS: Record<string, string> = {
  'partners.tag.name': 'A tag name has 1 to 32 characters.',
  'partners.tag.row_limit': 'A row has the most tags it may have.',
  'partners.tag.limit': 'The partner has the most tags it may have.',
  'partners.tag.in_use': 'The tag is on a row that you cannot change.',
};

/** The tags of the partner. Skipped for a viewer who reads no tagged kind. */
export function useTags(): Poll<{ rows: TagView[] }> {
  const { client } = useConsole();
  const scope = usePartnerScope();
  return usePoll((signal) => client.get<{ rows: TagView[] }>(scope.path('/tags'), undefined, signal), null, {
    key: scope.path(''),
    skip: !scope.canRead('links.read') && !scope.canRead('integrations.read') && !scope.canRead('campaigns.read'),
  });
}

/** The Tags filter of a toolbar: every tag of the partner by name. */
export function TagFilter({ tags, value, onChange }: { tags: readonly TagRef[]; value: string; onChange: (name: string) => void }): ReactNode {
  return <Select label="Tags" className="lw-partners-tag-filter" options={[{ value: '', label: 'All tags' }, ...tags.map((t) => ({ value: t.name, label: t.name }))]} value={value} onChange={(e) => onChange(e.currentTarget.value)} />;
}

export interface TagCellProps {
  kind: TagKind;
  rowId: string;
  rowName: string;
  current: readonly TagRef[];
  tags: readonly TagRef[];
  canWrite: boolean;
  onChanged: () => void;
  onManage: () => void;
}

/** The tags of one row, and the editor of a viewer who writes the kind. */
export function TagCell({ kind, rowId, rowName, current, tags, canWrite, onChanged, onManage }: TagCellProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [search, setSearch] = useState('');
  const set = useWrite((names: string[]) => client.put(scope.path('/tags/rows'), { kind, rowId, names }), { done: false, refusals: TAG_REFUSALS, onDone: onChanged });
  const chips = current.map((t) => <Badge key={t.id}>{t.name}</Badge>);
  if (!canWrite) return chips.length === 0 ? '-' : <span className="lw-partners-chips">{chips}</span>;
  const names = current.map((t) => t.name);
  const typed = search.trim();
  const shown = tags.filter((t) => t.name.toLowerCase().includes(typed.toLowerCase()));
  const fresh = typed !== '' && !tags.some((t) => t.name.toLowerCase() === typed.toLowerCase());
  const flip = (name: string, on: boolean): void => void set.run(on ? [...names, name] : names.filter((n) => n !== name));
  return (
    <Popover label={chips.length === 0 ? '+' : <span className="lw-partners-chips">{chips}</span>} title={`Tags of ${rowName}`} triggerClassName="lw-partners-tag-trigger">
      {(close) => (
        <div className="lw-partners-tag-editor">
          <Input label="Search or add a tag" value={search} maxLength={32} onChange={(e) => setSearch(e.currentTarget.value)} />
          {fresh ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={set.busy}
              onClick={() => {
                flip(typed, true);
                setSearch('');
              }}
            >
              {`Create "${typed}"`}
            </Button>
          ) : null}
          {shown.map((t) => (
            <Checkbox key={t.id} label={t.name} checked={names.includes(t.name)} disabled={set.busy} onChange={(e) => flip(t.name, e.currentTarget.checked)} />
          ))}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              close();
              onManage();
            }}
          >
            Manage tags
          </Button>
        </div>
      )}
    </Popover>
  );
}

/** The Manage tags dialog: each tag with its rows per kind, a new tag, and delete after a confirm. */
export function ManageTagsDialog({ tags, onChanged, onClose }: { tags: Poll<{ rows: TagView[] }>; onChanged: () => void; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const confirm = useConfirm();
  const [search, setSearch] = useState('');
  const done = (): void => {
    tags.refresh();
    onChanged();
  };
  const create = useWrite((name: string) => client.post(scope.path('/tags'), { name }), { done: 'The tag is added.', refusals: TAG_REFUSALS, onDone: done });
  const remove = useWrite((id: string) => client.request('DELETE', scope.path(`/tags/${id}`)), { done: 'The tag is deleted.', refusals: TAG_REFUSALS, onDone: done });
  const rows = tags.data?.rows ?? [];
  const typed = search.trim();
  const shown = rows.filter((t) => t.name.toLowerCase().includes(typed.toLowerCase()));
  const ask = async (t: TagView): Promise<void> => {
    const body = `It leaves ${t.counts.links} links, ${t.counts.integrations} integrations and ${t.counts.campaigns} campaigns, and every saved Tags filter.`;
    if (await confirm({ title: `Delete the tag ${t.name}?`, body, confirmLabel: 'Delete', danger: true })) await remove.run(t.id);
  };
  return (
    <Dialog open onClose={onClose} title="Manage tags" description={`${rows.length} tags`}>
      <Input label="Search or add a tag" value={search} maxLength={32} onChange={(e) => setSearch(e.currentTarget.value)} />
      {typed !== '' && !rows.some((t) => t.name.toLowerCase() === typed.toLowerCase()) ? (
        <Button variant="secondary" size="sm" disabled={create.busy} onClick={() => void create.run(typed).then(() => setSearch(''))}>
          {`Add "${typed}"`}
        </Button>
      ) : null}
      <table className="lw-partners-table" aria-label="Tags">
        <thead>
          <tr>
            <th>Tag</th>
            <th>Links</th>
            <th>Integrations</th>
            <th>Campaigns</th>
            <th aria-label="Delete" />
          </tr>
        </thead>
        <tbody>
          {shown.map((t) => (
            <tr key={t.id}>
              <td>
                <Badge>{t.name}</Badge>
              </td>
              <td>{t.counts.links}</td>
              <td>{t.counts.integrations}</td>
              <td>{t.counts.campaigns}</td>
              <td>
                <Button variant="ghost" size="sm" aria-label={`Delete ${t.name}`} disabled={remove.busy} onClick={() => void ask(t)}>
                  Delete
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="lw-console-actions">
        <Button onClick={onClose}>Done</Button>
      </div>
    </Dialog>
  );
}

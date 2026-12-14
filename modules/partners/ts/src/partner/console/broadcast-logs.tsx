/** @jsxImportSource react */
// The logs of the partner broadcasts (requested, scheduled, sent and rejected, with their figures)
// and the templates: "Start from" in the composer and "Save as template".
import { DataGrid, type GridColumn, type RowAction, useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Dialog, Input, Select, StatusBadge } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { BROADCAST_REFUSALS, type BroadcastView, channelLabel, type DraftInput, progressOf, stateOf } from './broadcast-form.mts';
import { count, dayTime } from './figures.tsx';
import { usePartnerScope } from './scope.tsx';

export interface TemplateView {
  id: string;
  name: string;
  draft: DraftInput;
  createdAt: string;
}

const figure = (b: BroadcastView, pick: (s: NonNullable<BroadcastView['stats']>) => number): string => (b.stats === null ? '-' : count(pick(b.stats)));

const COLUMNS: GridColumn<BroadcastView>[] = [
  { key: 'when', label: 'When', render: (b) => dayTime(b.send.sendAt ?? b.requestedAt ?? b.createdAt) },
  { key: 'channel', label: 'Kind', render: (b) => channelLabel(b.draft.channel) },
  { key: 'title', label: 'Title', grow: true, render: (b) => b.draft.title ?? b.draft.body.slice(0, 60) },
  { key: 'reach', label: 'Audience', render: (b) => (b.reach === null ? '-' : count(b.reach)) },
  { key: 'progress', label: 'Progress', render: progressOf },
  { key: 'sent', label: 'Delivered', render: (b) => figure(b, (s) => s.sent) },
  { key: 'failed', label: 'Failed', render: (b) => figure(b, (s) => s.failed) },
  {
    key: 'state',
    label: 'State',
    render: (b) => {
      const s = stateOf(b);
      return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
    },
  },
];

export interface LogsProps {
  rows: BroadcastView[] | undefined;
  error: Error | null;
  onRetry: () => void;
  /** Opens a draft or a rejected broadcast in the composer; null for a reader. */
  onEdit: ((b: BroadcastView) => void) | null;
  onChanged: () => void;
}

/** The logs of the broadcasts, newest first. A requested broadcast can go back to draft. */
export function BroadcastLogs({ rows, error, onRetry, onEdit, onChanged }: LogsProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const actions = (b: BroadcastView): RowAction[] => {
    if (onEdit === null) return [];
    if (b.state === 'draft' || b.state === 'rejected') return [{ id: 'edit', label: 'Edit', run: () => onEdit(b) }];
    if (b.state !== 'requested') return [];
    const withdraw = async (): Promise<void> => {
      await client.post(scope.path(`/broadcasts/${b.id}/cancel`));
      onChanged();
    };
    return [{ id: 'withdraw', label: 'Withdraw request', confirm: { title: 'Withdraw the request?', body: 'The broadcast becomes a draft again. The request still counts against today.' }, run: withdraw }];
  };
  return <DataGrid<BroadcastView> id="partner-broadcasts" label="Logs" rows={rows} error={error} onRetry={onRetry} rowKey={(b) => b.id} emptyText="No broadcasts yet." columns={COLUMNS} rowActions={actions} />;
}

/** "Start from": blank or a template, and the removal of the picked template. */
export function TemplatePick({ templates, onPick, onRemoved }: { templates: readonly TemplateView[]; onPick: (t: TemplateView | null) => void; onRemoved: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [picked, setPicked] = useState('');
  const remove = useWrite(() => client.request('DELETE', scope.path(`/broadcasts/templates/${picked}`)), {
    done: 'The template is deleted.',
    onDone: () => {
      setPicked('');
      onRemoved();
    },
  });
  const pick = (id: string): void => {
    setPicked(id);
    onPick(templates.find((t) => t.id === id) ?? null);
  };
  return (
    <span className="lw-partners-inline">
      <Select label="Start from" options={[{ value: '', label: 'Blank' }, ...templates.map((t) => ({ value: t.id, label: t.name }))]} value={picked} onChange={(e) => pick(e.target.value)} />
      {picked !== '' ? (
        <Button variant="ghost" size="sm" onClick={() => void remove.run()} disabled={remove.busy}>
          Delete template
        </Button>
      ) : null}
    </span>
  );
}

/** Saves the draft of the composer under a name. */
export function SaveTemplateDialog({ draft, onClose, onDone }: { draft: DraftInput; onClose: () => void; onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [name, setName] = useState('');
  const save = useWrite(() => client.post(scope.path('/broadcasts/templates'), { name: name.trim(), draft }), { done: 'The template is saved.', refusals: BROADCAST_REFUSALS, onDone });
  return (
    <Dialog open onClose={onClose} title="Save as template">
      <Input label="Template name" maxLength={60} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void save.run()} disabled={save.busy || name.trim() === ''}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}

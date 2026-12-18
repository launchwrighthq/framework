/** @jsxImportSource react */
// The Bots tab of the Links page: each bot of the partner with its state and reason, its default
// link, and its starts, opens and new users; the row menu (Open bot page, Edit, Withdraw or
// Delete), "Request a bot" and the empty state. It mounts while the bots switch is on.
import { consolePage, DataGrid, type GridColumn, type RowAction, StatePill, TimeCell, useConsole, useNavigate } from '@launchwrighthq/console/react';
import { type ReactNode, useState } from 'react';
import { BotCell, BotState, type BotWire, useBots } from './bot-parts.tsx';
import { BotRequestDialog } from './bot-request-dialog.tsx';
import { EmptyPanel } from './empty-panel.tsx';
import { count } from './figures.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/links/bots',
  permission: 'links.read',
  kinds: ['partner'],
  title: 'Links',
  feature: 'bots',
  nav: partnerNav('links', { label: 'Bots', index: 2 }),
});

/** A figure of a bot that is not live yet shows a dash. */
const figure = (b: BotWire, n: number): string => (b.state === 'active' || b.state === 'suspended' ? count(n) : '-');

const COLUMNS: GridColumn<BotWire>[] = [
  { key: 'name', label: 'Bot', grow: true, render: (b) => <BotCell name={b.name} username={b.username} suggested={b.suggestedUsername} /> },
  { key: 'state', label: 'State', render: (b) => <BotState bot={b} /> },
  { key: 'link', label: 'Link', render: (b) => (b.link === null ? '-' : <strong>c{b.link.code}</strong>) },
  { key: 'starts', label: 'Starts', render: (b) => figure(b, b.figures.starts) },
  { key: 'opens', label: 'Opens', render: (b) => figure(b, b.figures.opens) },
  { key: 'registered', label: 'Registered', render: (b) => figure(b, b.figures.registered) },
  { key: 'createdAt', label: 'Created', sortable: true, render: (b) => <TimeCell at={b.createdAt} /> },
];

/** The row menu of a bot. The writes need `links.write`. */
function useRowActions(refresh: () => void, open: (b: BotWire) => void, edit: (b: BotWire) => void): (b: BotWire) => RowAction[] {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const write = scope.canWrite('links.write');
  const remove = async (b: BotWire): Promise<void> => {
    await client.request('DELETE', scope.path(`/bots/${b.id}`));
    refresh();
  };
  return (b) => {
    if (b.state === 'deleted' || b.state === 'withdrawn') return [{ id: 'open', label: 'Open bot page', run: () => open(b) }];
    const editable = write && b.pendingEdit === null && (b.editMode === 'direct' || b.editMode === 'request');
    const waiting = b.state === 'requested';
    return [
      { id: 'open', label: 'Open bot page', run: () => open(b) },
      ...(editable ? [{ id: 'edit', label: 'Edit', run: () => edit(b) }] : []),
      ...(write
        ? [
            waiting
              ? { id: 'withdraw', label: 'Withdraw request', danger: true, confirm: { title: `Withdraw the request of ${b.name}?`, body: 'The operator sees it no more. You can request it again.', danger: true }, run: () => remove(b) }
              : { id: 'delete', label: 'Delete bot', danger: true, confirm: { title: `Delete ${b.name}?`, body: 'The bot stops serving your readers. Its links stay.', danger: true }, run: () => remove(b) },
          ]
        : []),
    ];
  };
}

export interface BotsPanelProps {
  level?: 1 | 2;
  /** Opens a bot page. Default: the bot page route of the partner console. */
  onOpen?: (id: string) => void;
}

/** The Bots panel, for the partner console and the Bots tab of the operator. */
export function BotsPanel({ level = 1, onOpen }: BotsPanelProps): ReactNode {
  const navigate = useNavigate();
  const scope = usePartnerScope();
  const list = useBots();
  const [editing, setEditing] = useState<BotWire | 'new' | null>(null);
  const open = (b: BotWire): void => (onOpen === undefined ? void navigate(`/links/bots/${b.id}`) : onOpen(b.id));
  const rowActions = useRowActions(list.refresh, open, setEditing);
  const data = list.data;
  const request = scope.canWrite('links.write') ? { label: 'Request a bot', onClick: () => setEditing('new') } : undefined;
  return (
    <>
      <PanelHead level={level} title="Bots" status={data !== undefined ? <StatePill tone="neutral">{`${data.live} of ${data.max} bots`}</StatePill> : null} {...(request === undefined ? {} : { primary: request })} />
      {data !== undefined && data.rows.length === 0 ? (
        <EmptyPanel icon="bot" title="No bots yet." description="A bot of your own greets your readers and opens the app." {...(request === undefined ? {} : { action: request })} />
      ) : (
        <DataGrid<BotWire>
          id="partner-bots"
          label="Bots"
          rows={data?.rows}
          error={list.error}
          onRetry={list.refresh}
          rowKey={(b) => b.id}
          emptyText="No bots yet."
          columns={COLUMNS}
          onRowClick={open}
          rowActions={rowActions}
        />
      )}
      {editing !== null ? (
        <BotRequestDialog
          {...(editing === 'new' ? {} : { bot: editing })}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            list.refresh();
          }}
        />
      ) : null}
    </>
  );
}

export default function PartnerBots(): ReactNode {
  return <BotsPanel />;
}

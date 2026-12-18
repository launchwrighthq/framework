import { BlockSkeleton, Dialog } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, usePoll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { CellLines, StatePill } from '../../react/services/grid-cells.tsx';
import type { RowAction } from '../../react/services/grid-row-actions.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/bots',
  permission: 'telegram.bots.read',
  nav: { group: 'platform', parent: 'integrations', label: 'console.nav.bots', icon: 'bot', order: 30 },
});

// Local copies of `BotView` and `BotDetailView` of `@launchwrighthq/telegram/console`: the console
// package does not depend on `telegram`.
interface BotRow {
  id: number;
  name: string;
  username: string | null;
  kind: string;
  transport: 'webhook' | 'polling';
  source: 'config' | 'db';
  state: 'active' | 'disabled';
}

interface BotDetail extends BotRow {
  checklist: Array<{ key: string; label: string; path: string; want: boolean; actual: boolean | null; status: 'done' | 'todo' | 'manual' }>;
  unknownChecklistKeys: string[];
  webhook: { url: string; expectedUrl: string | null; ok: boolean; pendingUpdateCount: number; lastErrorMessage: string | null } | null;
  remoteError: string | null;
}

const STATUS_TONE = { done: 'success', todo: 'error', manual: 'neutral' } as const;

/** The placeholder height of the details of a bot: the webhook line and a short checklist. */
const DETAILS_HEIGHT = 160;

/** The checklist and the webhook of one bot, read from Telegram when the dialog opens. */
function BotDetails({ id }: { id: number }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<BotDetail>(`/bots/${id}`, undefined, signal), null, { key: id });
  const bot = poll.data;
  if (bot === undefined) return poll.error ? <p>{poll.error.message}</p> : <BlockSkeleton height={DETAILS_HEIGHT} />;
  return (
    <>
      {bot.remoteError ? <p className="lw-console-form-error">{bot.remoteError}</p> : null}
      {bot.webhook ? (
        <p>
          Webhook <StatePill tone={bot.webhook.ok ? 'success' : 'error'}>{bot.webhook.ok ? 'ok' : 'wrong'}</StatePill> {bot.webhook.url || 'none'}, {bot.webhook.pendingUpdateCount} pending
          {bot.webhook.lastErrorMessage ? `, last error: ${bot.webhook.lastErrorMessage}` : ''}
        </p>
      ) : null}
      <ul className="lw-console-checklist">
        {bot.checklist.map((c) => (
          <li key={c.key}>
            <StatePill tone={STATUS_TONE[c.status]}>{c.status}</StatePill> {c.label}: {c.want ? 'on' : 'off'} (BotFather: {c.path})
          </li>
        ))}
      </ul>
      {bot.checklist.length === 0 && !bot.remoteError ? <p>No checklist rows in config.</p> : null}
    </>
  );
}

/** The Telegram bots of the tenant: state, checklist, menu sync, webhook and turn off. */
export default function Bots(): ReactNode {
  const { client, can } = useConsole();
  const [open, setOpen] = useState<BotRow | null>(null);
  const sync = useWrite((id: number) => client.post(`/bots/${id}/menu-sync`, {}));
  const webhook = useWrite((id: number) => client.post(`/bots/${id}/webhook`, {}));
  const disable = useWrite((id: number) => client.post(`/bots/${id}/disable`, {}), { onDone: refreshAll });
  const write = can('telegram.bots.write');
  const actions = (r: BotRow): RowAction[] => {
    const live = write && r.state === 'active';
    return [
      { id: 'details', label: 'Details', run: () => setOpen(r) },
      ...(live
        ? [
            {
              id: 'sync',
              label: 'Sync menu',
              run: async () => {
                await sync.run(r.id);
              },
            },
          ]
        : []),
      ...(live && r.transport === 'webhook'
        ? [
            {
              id: 'webhook',
              label: 'Set webhook',
              run: async () => {
                await webhook.run(r.id);
              },
            },
          ]
        : []),
      ...(live && r.source === 'db'
        ? [
            {
              id: 'disable',
              label: 'Turn off',
              danger: true,
              confirm: { title: `Turn off ${r.name}?`, body: 'Its webhook stops answering.', danger: true },
              run: async () => {
                await disable.run(r.id);
              },
            },
          ]
        : []),
    ];
  };
  return (
    <>
      <EndpointGrid<BotRow>
        id="bots"
        label="Bots"
        module="telegram"
        path="/bots"
        rowKey={(r) => String(r.id)}
        onRowClick={setOpen}
        rowActions={actions}
        columns={[
          { key: 'name', label: 'Bot', grow: true, render: (r) => <CellLines lines={[r.name, r.username ? `@${r.username}` : null]} /> },
          { key: 'kind', label: 'Kind', render: (r) => <code>{r.kind}</code> },
          { key: 'transport', label: 'Transport' },
          { key: 'source', label: 'Source', render: (r) => (r.source === 'db' ? 'Console' : 'Config') },
          { key: 'state', label: 'State', render: (r) => <StatePill tone={r.state === 'active' ? 'success' : 'neutral'}>{r.state}</StatePill> },
        ]}
      />
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? `Bot ${open.name}` : ''}>
        {open ? <BotDetails id={open.id} /> : null}
      </Dialog>
    </>
  );
}

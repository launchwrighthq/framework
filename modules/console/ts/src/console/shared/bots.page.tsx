import { Badge, BlockSkeleton, Button, Dialog } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { refreshAll, usePoll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/bots',
  permission: 'telegram.bots.read',
  nav: { group: 'integrations', label: 'console.nav.bots', icon: 'bot', order: 30 },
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
          Webhook <Badge tone={bot.webhook.ok ? 'success' : 'error'}>{bot.webhook.ok ? 'ok' : 'wrong'}</Badge> {bot.webhook.url || 'none'}, {bot.webhook.pendingUpdateCount} pending
          {bot.webhook.lastErrorMessage ? `, last error: ${bot.webhook.lastErrorMessage}` : ''}
        </p>
      ) : null}
      <ul>
        {bot.checklist.map((c) => (
          <li key={c.key}>
            <Badge tone={STATUS_TONE[c.status]}>{c.status}</Badge> {c.label}: {c.want ? 'on' : 'off'} (BotFather: {c.path})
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
  const confirm = useConfirm();
  const [open, setOpen] = useState<BotRow | null>(null);
  const sync = useWrite((id: number) => client.post(`/bots/${id}/menu-sync`, {}));
  const webhook = useWrite((id: number) => client.post(`/bots/${id}/webhook`, {}));
  const disable = useWrite((id: number) => client.post(`/bots/${id}/disable`, {}), { onDone: refreshAll });
  const write = can('telegram.bots.write');
  return (
    <>
      <EndpointGrid<BotRow>
        id="bots"
        label="Bots"
        module="telegram"
        path="/bots"
        rowKey={(r) => String(r.id)}
        columns={[
          { key: 'name', label: 'Name' },
          { key: 'username', label: 'Bot', render: (r) => (r.username ? `@${r.username}` : '') },
          { key: 'transport', label: 'Transport' },
          { key: 'source', label: 'Source' },
          { key: 'state', label: 'State', render: (r) => <Badge tone={r.state === 'active' ? 'success' : 'neutral'}>{r.state}</Badge> },
          {
            key: 'actions',
            label: '',
            render: (r) => (
              <div className="lw-console-actions">
                <Button size="sm" variant="ghost" onClick={() => setOpen(r)}>
                  Details
                </Button>
                {write && r.state === 'active' ? (
                  <>
                    <Button variant="secondary" size="sm" loading={sync.busy} onClick={() => void sync.run(r.id)}>
                      Sync menu
                    </Button>
                    {r.transport === 'webhook' ? (
                      <Button variant="secondary" size="sm" loading={webhook.busy} onClick={() => void webhook.run(r.id)}>
                        Set webhook
                      </Button>
                    ) : null}
                  </>
                ) : null}
                {write && r.state === 'active' && r.source === 'db' ? (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      if (await confirm({ title: `Turn off ${r.name}?`, body: 'Its webhook stops answering.', danger: true })) await disable.run(r.id);
                    }}
                  >
                    Turn off
                  </Button>
                ) : null}
              </div>
            ),
          },
        ]}
      />
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? `Bot ${open.name}` : ''}>
        {open ? <BotDetails id={open.id} /> : null}
      </Dialog>
    </>
  );
}

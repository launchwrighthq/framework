/** @jsxImportSource react */
// The BotFather checklist of a live bot: the settings that the Bot API cannot set, one numbered row
// each with the BotFather path and its state, read from Telegram when the dialog opens.
import { useConsole, usePoll } from '@launchwrighthq/console/react';
import { Alert, Button, Dialog, StatusBadge, type StatusTone } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { BotWire } from './bot-parts.tsx';
import { usePartnerScope } from './scope.tsx';

interface ChecklistRow {
  key: string;
  label: string;
  path: string;
  status: 'done' | 'todo' | 'manual' | 'unknown';
}

const STATUS: Record<ChecklistRow['status'], { label: string; tone: StatusTone }> = {
  done: { label: 'Done', tone: 'success' },
  todo: { label: 'To do', tone: 'neutral' },
  manual: { label: 'Check by hand', tone: 'info' },
  unknown: { label: 'Telegram did not answer', tone: 'warning' },
};

export function BotChecklistDialog({ bot, onClose }: { bot: BotWire; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const read = usePoll((signal) => client.get<{ rows: ChecklistRow[]; answered: boolean }>(scope.path(`/bots/${bot.id}/checklist`), undefined, signal), null, { key: `${scope.path('')}:${bot.id}` });
  const data = read.data;
  const handle = bot.username === null ? 'the bot' : `@${bot.username}`;
  return (
    <Dialog open onClose={onClose} title="BotFather" description={`Open @BotFather, pick ${handle}, then Bot Settings. Each row checks itself.`}>
      {read.error !== null ? <Alert tone="error">{read.error.message}</Alert> : null}
      {data !== undefined && !data.answered ? <Alert tone="warning">Telegram did not answer. Try again in a minute.</Alert> : null}
      {data !== undefined && data.rows.length > 0 ? (
        <ol className="lw-partners-checklist" aria-label="BotFather checklist">
          {data.rows.map((r) => (
            <li key={r.key}>
              <span className="lw-partners-stack">
                <strong>{r.label}</strong>
                <small>{r.path}</small>
              </span>
              <StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={read.refresh}>
          Check again
        </Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  );
}

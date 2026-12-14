/** @jsxImportSource react */
// The sheet of one partner bot on the operator Bots page: its face, the creation link of the manager
// bot with Open Telegram and Cancel, the free bots of the pool to assign, the activation steps with
// Telegram's answer, and Retry, Edit, Reject and Delete bot.
import { useConfirm, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Badge, Button, CopyButton, Dialog, Input, ReasonDialog, Sheet, Textarea } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { BOT_REFUSALS, type BotWire } from '../../partner/console/bot-parts.tsx';
import { shortDay } from '../../partner/console/figures.tsx';
import { type LeaseWire, Standing, StepList } from './bot-steps.tsx';

export interface BotReview {
  bot: BotWire;
  partner: { id: string; slug: string; name: string };
  lease: LeaseWire | null;
  pooledMatch: { telegramBotId: string; username: string; freeSince: string | null } | null;
}

interface PoolRow {
  telegramBotId: string;
  username: string | null;
  freeSince: string | null;
}

const SHEET_REFUSALS: Record<string, string> = {
  ...BOT_REFUSALS,
  'partners.bot.no_manager': 'The app runs no manager bot. Set config telegram.managed first.',
  'partners.bot.not_waiting': 'This bot has a Telegram bot already.',
  'partners.bot.not_approved': 'Approve the request first.',
  'partners.bot.not_in_pool': 'Another request took that bot. Pick another one.',
  'partners.bot.not_creating': 'The creation ended already.',
  'approvals.transition.conflict': 'Somebody decided this request already.',
};

/** The art of a bot in words. */
export const artLabel = (art: BotWire['art']): string => (art === null ? 'Auto' : art.kind === 'brand' ? `Brand art ${art.key}` : `Upload, ${art.media}`);

export function BotFacts({ bot }: { bot: Pick<BotWire, 'username' | 'suggestedUsername' | 'link' | 'art' | 'welcomeText' | 'note'> }): ReactNode {
  return (
    <dl className="lw-partners-facts">
      <div>
        <dt>Username</dt>
        <dd>{bot.username !== null ? `@${bot.username}` : `@${bot.suggestedUsername}, asked`}</dd>
      </div>
      {bot.link !== null ? (
        <div>
          <dt>Link</dt>
          <dd>c{bot.link.code}</dd>
        </div>
      ) : null}
      <div>
        <dt>Art</dt>
        <dd>{artLabel(bot.art)}</dd>
      </div>
      <div>
        <dt>Message</dt>
        <dd>{bot.welcomeText === null ? 'Auto' : 'Custom'}</dd>
      </div>
      {bot.note !== null ? (
        <div>
          <dt>Note</dt>
          <dd>{bot.note}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function FaceDialog({ bot, onClose, onDone }: { bot: BotWire; onClose: () => void; onDone: (r: BotReview) => void }): ReactNode {
  const { client } = useConsole();
  const [name, setName] = useState(bot.name);
  const [text, setText] = useState(bot.welcomeText ?? '');
  const [button, setButton] = useState(bot.welcomeButton ?? '');
  const bad = name.trim().length < 3 || name.trim().length > 64 || text.length > 1_000 || button.length > 24 || (button.trim() !== '' && text.trim() === '');
  const body = { name: name.trim(), welcomeText: text.trim() === '' ? null : text.trim(), welcomeButton: button.trim() === '' ? null : button.trim(), art: bot.art };
  const save = useWrite(() => client.request<BotReview>('PATCH', `/partner-bots/${bot.id}`, { body }), { done: 'The bot is saved.', refusals: SHEET_REFUSALS, onDone });
  return (
    <Dialog open onClose={onClose} title={`Edit ${bot.name}`} description="The change applies at once. The partner sees it.">
      <Input label="Bot name" maxLength={64} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      <Textarea label="Welcome text" hint="Empty: the product's welcome." rows={3} value={text} onChange={(e) => setText(e.currentTarget.value)} />
      <Input label="Button" maxLength={24} value={button} onChange={(e) => setButton(e.currentTarget.value)} />
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void save.run()} disabled={save.busy || bad}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}

function CreateSection({ review, onChange }: { review: BotReview; onChange: (r: BotReview) => void }): ReactNode {
  const { client } = useConsole();
  const [link, setLink] = useState<string | null>(null);
  const id = review.bot.id;
  const open = useWrite(() => client.post<{ link: string; review: BotReview }>(`/partner-bots/${id}/${review.bot.state === 'requested' ? 'create' : 'creating'}`), {
    done: false,
    refusals: SHEET_REFUSALS,
    onDone: (out) => {
      setLink(out.link);
      onChange(out.review);
    },
  });
  const cancel = useWrite(() => client.post<BotReview>(`/partner-bots/${id}/cancel`), {
    done: 'The creation is cancelled.',
    refusals: SHEET_REFUSALS,
    onDone: (r) => {
      setLink(null);
      onChange(r);
    },
  });
  return (
    <section className="lw-partners-fieldset" aria-label="Create link">
      <h4>Create link</h4>
      {link === null ? (
        <Button onClick={() => void open.run()} disabled={open.busy}>
          {review.bot.state === 'requested' ? 'Approve and create' : 'Show the creation link'}
        </Button>
      ) : (
        <>
          <span className="lw-partners-address">
            <code className="lw-partners-mono">{link}</code>
            <CopyButton text={link} label="Copy" />
          </span>
          <div className="lw-console-actions">
            <Button variant="ghost" onClick={() => void cancel.run()} disabled={cancel.busy}>
              Cancel
            </Button>
            <a className="lw-partners-button-link" href={link} target="_blank" rel="noopener noreferrer">
              Open Telegram
            </a>
          </div>
        </>
      )}
      <p className="lw-partners-muted">Open it on the account that owns the manager bot. The new bot joins this request by its username, else as that account's only waiting request.</p>
    </section>
  );
}

function AssignSection({ id, onChange }: { id: string; onChange: (r: BotReview) => void }): ReactNode {
  const { client } = useConsole();
  const pool = usePoll((signal) => client.get<{ rows: PoolRow[] }>('/partner-bots/pool', undefined, signal), null, { key: id });
  const assign = useWrite((bot: string) => client.post<BotReview>(`/partner-bots/${id}/assign`, { telegramBotId: bot }), { done: 'The bot is assigned. Its steps run now.', refusals: SHEET_REFUSALS, onDone: onChange, key: (bot) => bot });
  const rows = pool.data?.rows ?? [];
  if (rows.length === 0) return null;
  return (
    <section className="lw-partners-fieldset" aria-label="Free bots">
      <h4>Or assign a free bot</h4>
      <ul className="lw-partners-drawer-list">
        {rows.map((p) => (
          <li key={p.telegramBotId}>
            <span>
              <strong>{p.username === null ? `Bot ${p.telegramBotId}` : `@${p.username}`}</strong>
              <small>{p.freeSince === null ? 'Never leased' : `Free since ${shortDay(p.freeSince)}`}</small>
            </span>
            <Button variant="secondary" size="sm" onClick={() => void assign.run(p.telegramBotId)} disabled={assign.isBusy(p.telegramBotId)}>
              Assign
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Footer({ review, onChange, onEdit }: { review: BotReview; onChange: (r: BotReview) => void; onEdit: () => void }): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const [rejecting, setRejecting] = useState(false);
  const bot = review.bot;
  const retry = useWrite(() => client.post<BotReview>(`/partner-bots/${bot.id}/retry`), { done: 'The steps run again.', refusals: SHEET_REFUSALS, onDone: onChange });
  const remove = useWrite(() => client.request<BotReview>('DELETE', `/partner-bots/${bot.id}`), { done: 'The bot is deleted.', refusals: SHEET_REFUSALS, onDone: onChange });
  const reject = useWrite((reason: string) => client.post(`/partner-requests/${bot.requestId ?? ''}/reject`, { reason }), { done: 'The request is rejected.', refusals: SHEET_REFUSALS, onDone: () => setRejecting(false) });
  const gone = bot.state === 'deleted' || bot.state === 'rejected' || bot.state === 'withdrawn';
  const askDelete = async (): Promise<void> => {
    if (await confirm({ title: `Delete ${bot.name}?`, body: 'The lease ends. The bot answers with a moved card and goes back to the pool.', confirmLabel: 'Delete bot', danger: true })) await remove.run();
  };
  if (gone) return null;
  return (
    <div className="lw-console-actions">
      <Button variant="danger" onClick={() => void askDelete()} disabled={remove.busy}>
        Delete bot
      </Button>
      {bot.requestId !== null && can('approvals.review') ? (
        <Button variant="ghost" onClick={() => setRejecting(true)}>
          Reject…
        </Button>
      ) : null}
      <Button variant="secondary" onClick={onEdit}>
        Edit
      </Button>
      {review.lease?.steps.failed != null ? (
        <Button onClick={() => void retry.run()} disabled={retry.busy}>
          Retry
        </Button>
      ) : null}
      <ReasonDialog open={rejecting} onClose={() => setRejecting(false)} title="Reject the request" description="The reason goes to the partner." reasonLabel="Reason" confirmLabel="Reject" danger onConfirm={async (reason) => {
          await reject.run(reason);
        }}
      />
    </div>
  );
}

/** The sheet of one bot. */
export function BotSheet({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }): ReactNode {
  const { client } = useConsole();
  const read = usePoll((signal) => client.get<BotReview>(`/partner-bots/${id}`, undefined, signal), 15_000, { key: id });
  const [editing, setEditing] = useState(false);
  const r = read.data;
  const change = (next: BotReview): void => {
    read.amend(() => next);
    setEditing(false);
    onChanged();
  };
  const waiting = r !== undefined && (r.bot.state === 'requested' || (r.bot.state === 'approved' && (r.lease === null || r.lease.botId === null)));
  return (
    <Sheet open onClose={onClose} title={r?.bot.name ?? 'Bot'} description={r === undefined ? undefined : `${r.partner.name} (${r.partner.slug}), created ${shortDay(r.bot.createdAt)}`}>
      {read.error !== null ? <Alert tone="error">{read.error.message}</Alert> : null}
      {r !== undefined ? (
        <>
          <span className="lw-partners-inline">
            <Badge tone="info">Bot</Badge>
            <Standing row={{ state: r.bot.state, lease: r.lease, reason: r.bot.reason }} />
          </span>
          {r.bot.reason !== null ? <p className="lw-partners-muted">{r.bot.reason}</p> : null}
          <BotFacts bot={r.bot} />
          {r.pooledMatch !== null ? <Alert tone="info">{`A free bot of the pool holds @${r.pooledMatch.username}. Assign it below.`}</Alert> : null}
          {waiting ? <CreateSection review={r} onChange={change} /> : null}
          <h4>Activation</h4>
          <StepList state={r.bot.state} lease={r.lease} />
          {waiting && r.bot.state === 'approved' ? <AssignSection id={r.bot.id} onChange={change} /> : null}
          <Footer review={r} onChange={change} onEdit={() => setEditing(true)} />
          {editing ? <FaceDialog bot={r.bot} onClose={() => setEditing(false)} onDone={change} /> : null}
        </>
      ) : null}
    </Sheet>
  );
}

/** @jsxImportSource react */
// The reviews of the bot, bot edit and broadcast requests in the operator request sheet: the face of
// the bot with its username and the chat as a reader meets it, the change that an edit proposes,
// and what a broadcast sends, to whom, and how it reads.
import { DataGrid } from '@launchwrighthq/console/react';
import { Alert, type BadgeTone } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { BotWire } from '../../partner/console/bot-parts.tsx';
import { ChatPreview } from '../../partner/console/chat-preview.tsx';
import { count, dayTime } from '../../partner/console/figures.tsx';
import { artLabel, BotFacts } from './bot-sheet.tsx';
import type { LeaseWire } from './bot-steps.tsx';

export const BOT_KIND = 'partners.bot';
export const BOT_UPDATE_KIND = 'partners.bot_update';
export const BROADCAST_KIND = 'partners.broadcast';

/** The badge tone of each request kind, so one queue reads at a glance. */
export const KIND_TONES: Record<string, BadgeTone> = { 'partners.payout': 'success', [BOT_KIND]: 'info', [BOT_UPDATE_KIND]: 'secondary', [BROADCAST_KIND]: 'warning' };

interface BotDetail {
  bot: BotWire;
  lease: LeaseWire | null;
  pooledMatch: { username: string } | null;
}

type Face = Pick<BotWire, 'name' | 'welcomeText' | 'welcomeButton' | 'art'>;

interface BroadcastDetail {
  broadcast: { id: string; state: string; reach: number | null; draft: { channel: string; title?: string; body: string; links?: string[]; bot?: string; sendAt?: string; offer?: { kind: string }; criteria?: Record<string, unknown> } };
  words: { fallback: string; byLocale: Record<string, { title?: string; text: string; image?: string; action?: { label: string } }> };
  sender: string | null;
  reachNow: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const cardOf = (face: Face) => ({ image: null, artTitle: face.name, text: face.welcomeText, button: face.welcomeButton, video: face.art?.kind === 'upload' && face.art.media === 'video' });

function BotReviewView({ detail }: { detail: BotDetail }): ReactNode {
  return (
    <>
      <BotFacts bot={detail.bot} />
      {detail.pooledMatch !== null ? <Alert tone="info">{`A free bot of the pool holds @${detail.pooledMatch.username}.`}</Alert> : null}
      <ChatPreview name={detail.bot.name} card={cardOf(detail.bot)} />
      <p className="lw-partners-muted">Approve keeps the request open until the bot is live. Create it on the Bots page.</p>
    </>
  );
}

interface Change {
  field: string;
  before: string;
  after: string;
}

function BotUpdateView({ bot, proposed }: { bot: BotWire; proposed: Face }): ReactNode {
  const text = (t: string | null): string => t ?? 'Auto';
  const rows: Change[] = [
    { field: 'Name', before: bot.name, after: proposed.name },
    { field: 'Art', before: artLabel(bot.art), after: artLabel(proposed.art) },
    { field: 'Welcome', before: text(bot.welcomeText), after: text(proposed.welcomeText) },
    { field: 'Button', before: bot.welcomeButton ?? '-', after: proposed.welcomeButton ?? '-' },
  ];
  return (
    <>
      <DataGrid<Change>
        id="bot-edit-change"
        label="Proposed change"
        plain
        rows={rows}
        rowKey={(r) => r.field}
        columns={[
          { key: 'field', label: 'Field' },
          { key: 'before', label: 'Now' },
          { key: 'after', label: 'Proposed', render: (r) => (r.before === r.after ? r.after : <strong>{r.after}</strong>) },
        ]}
      />
      <ChatPreview name={proposed.name} card={cardOf(proposed)} label="Proposed preview" />
    </>
  );
}

function BroadcastView({ detail }: { detail: BroadcastDetail }): ReactNode {
  const d = detail.broadcast.draft;
  const message = detail.words.byLocale[detail.words.fallback];
  const links = d.links === undefined ? 'All links of the partner' : `${d.links.length} ${d.links.length === 1 ? 'link' : 'links'}`;
  const criteria = Object.keys(d.criteria ?? {});
  return (
    <>
      <dl className="lw-partners-facts">
        <div>
          <dt>Kind</dt>
          <dd>{`${d.channel === 'telegram' ? 'Telegram' : 'Web push'}${detail.sender !== null ? ', through a partner bot' : ''}`}</dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>{d.sendAt === undefined ? 'On approval' : `${dayTime(d.sendAt)} UTC`}</dd>
        </div>
        <div>
          <dt>Audience</dt>
          <dd>{criteria.length === 0 ? links : `${links}, ${criteria.join(', ')}`}</dd>
        </div>
        <div>
          <dt>Reach</dt>
          <dd>{`${count(detail.reachNow)} users now${detail.broadcast.reach !== null ? `, ${count(detail.broadcast.reach)} at the request` : ''}`}</dd>
        </div>
        <div>
          <dt>Offer</dt>
          <dd>{d.offer?.kind ?? 'None'}</dd>
        </div>
      </dl>
      {message !== undefined ? (
        <ChatPreview name={d.title ?? 'Message'} start={null} label="Message preview" card={{ image: message.image ?? null, artTitle: message.title ?? d.title ?? '', text: message.text, button: message.action?.label ?? null }} />
      ) : null}
    </>
  );
}

/** The review of a bot, bot edit or broadcast request, or null for another kind. */
export function kindReview(kind: string, detail: unknown): ReactNode {
  if (!isObject(detail)) return null;
  if (kind === BOT_KIND && isObject(detail.bot)) return <BotReviewView detail={detail as unknown as BotDetail} />;
  if (kind === BOT_UPDATE_KIND && isObject(detail.bot) && isObject(detail.proposed)) {
    const d = detail as unknown as { bot: BotDetail; proposed: Face };
    return <BotUpdateView bot={d.bot.bot} proposed={d.proposed} />;
  }
  if (kind === BROADCAST_KIND && isObject(detail.broadcast)) return <BroadcastView detail={detail as unknown as BroadcastDetail} />;
  return null;
}

/** The confirm of a broadcast approval: its title and its reach now. */
export function broadcastConfirm(detail: unknown): { title: string; body: string } | null {
  if (!isObject(detail) || !isObject(detail.broadcast)) return null;
  const d = detail as unknown as BroadcastDetail;
  const title = d.broadcast.draft.title ?? d.broadcast.draft.body.slice(0, 40);
  return { title: `Send "${title}"?`, body: `It goes to about ${count(d.reachNow)} users of the partner${d.broadcast.draft.sendAt === undefined ? ' now' : ' at its time'}. It sends once.` };
}

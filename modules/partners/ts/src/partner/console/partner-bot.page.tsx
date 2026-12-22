/** @jsxImportSource react */
// The page of one bot: its face (username with copy, state, default link), its readers, the figures
// of its links against the prior period with the paying and played-first people, the users per day,
// the links that open it with "New link", the chat as a reader meets it, the BotFather checklist,
// and Edit, which files a `bot_update` request for a live bot.
import { type ConsoleRange, consolePage, CounterGroup, StackedBars, useConsole, useNavigate, useParams, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Badge, Button, Card, CopyButton, Dialog, EmptyState, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { BotChecklistDialog } from './bot-checklist.tsx';
import { BOT_REFUSALS, BotState, type BotWire } from './bot-parts.tsx';
import { BotRequestDialog } from './bot-request-dialog.tsx';
import { ChatPreview } from './chat-preview.tsx';
import { count, money, partnerRange, PARTNER_RANGES, shortDay } from './figures.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';

export const meta = consolePage({
  path: '/links/bots/:id',
  permission: 'links.read',
  kinds: ['partner'],
  title: 'Bot',
  feature: 'bots',
});

interface Figures {
  starts: number;
  blocked: number;
  opens: number;
  registered: number;
}

interface BotLinkRow {
  id: string;
  code: number;
  name: string;
  isDefault: boolean;
  archived: boolean;
  urls: Array<{ kind: string; url: string }>;
  opens: number;
  newUsers: number;
  /** Absent while the viewer may not see payments. */
  revenueMinor?: number;
}

/** The answer of `GET /bots/:id`. */
export interface BotPageView {
  bot: BotWire;
  figures: Figures;
  prior?: Figures;
  readers: number;
  links: BotLinkRow[];
  currency: string;
  usersPerDay: Array<{ day: string; new: number; returning: number }>;
  /** Absent while the viewer may not see payments. */
  paying?: number;
  playedFirst: number;
}

function Readers({ page }: { page: BotPageView }): ReactNode {
  const f = page.figures;
  return (
    <Card title="Readers" description="Everyone who started the bot, and who may get a message from it.">
      <CounterGroup
        label="Readers"
        range="all"
        counters={[
          { key: 'may', label: 'May message', value: Math.max(0, page.readers - f.blocked), hint: 'not blocked' },
          { key: 'readers', label: 'Readers', value: page.readers },
          { key: 'blocked', label: 'Blocked', value: f.blocked, inverse: true },
        ]}
      />
    </Card>
  );
}

function LinkFigures({ page, range, onRange }: { page: BotPageView; range: ConsoleRange; onRange: (r: ConsoleRange) => void }): ReactNode {
  const { figures: f, prior: p } = page;
  const revenue = page.links.reduce((sum, l) => sum + (l.revenueMinor ?? 0), 0);
  return (
    <Card title="Overview">
      <CounterGroup
        label="Bot figures"
        range={range}
        ranges={PARTNER_RANGES}
        onRangeChange={onRange}
        counters={[
          { key: 'starts', label: 'Started', value: f.starts, prior: p?.starts ?? null },
          { key: 'opens', label: 'Opens', value: f.opens, prior: p?.opens ?? null },
          { key: 'registered', label: 'Registered', value: f.registered, prior: p?.registered ?? null },
          ...(page.paying !== undefined ? [{ key: 'paying', label: 'Paying', value: page.paying, hint: 'paid first' }] : []),
          { key: 'playedFirst', label: 'Played first', value: page.playedFirst, hint: 'started content' },
          ...(page.paying !== undefined ? [{ key: 'revenue', label: 'Net revenue', value: revenue, format: (n: number) => money(n, page.currency) }] : []),
        ]}
      />
    </Card>
  );
}

function UsersPerDay({ page }: { page: BotPageView }): ReactNode {
  const rows = page.usersPerDay.map((d) => ({ at: d.day, new: d.new, returning: d.returning }));
  return (
    <Card title="Users per day" description="New and returning users of the links of the bot, per UTC day of the range.">
      {rows.length === 0 ? (
        <EmptyState title="No users in this range" />
      ) : (
        <StackedBars
          label="Users of the bot per UTC day"
          rows={rows}
          series={[
            { key: 'new', label: 'New' },
            { key: 'returning', label: 'Returning' },
          ]}
          formatTime={(at) => shortDay(String(at))}
        />
      )}
    </Card>
  );
}

function NewLinkDialog({ bot, onClose, onDone }: { bot: BotWire; onClose: () => void; onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [name, setName] = useState('');
  const save = useWrite(() => client.post(scope.path(`/bots/${bot.id}/links`), { name: name.trim() }), { done: 'The link is made.', refusals: BOT_REFUSALS, onDone });
  return (
    <Dialog open onClose={onClose} title={`New link of ${bot.name}`} description="A link that opens the bot. Its starts and opens count on it.">
      <Input label="Name" maxLength={40} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void save.run()} disabled={save.busy || name.trim() === ''}>
          Create link
        </Button>
      </div>
    </Dialog>
  );
}

function BotLinks({ page, onNew }: { page: BotPageView; onNew: (() => void) | null }): ReactNode {
  return (
    <Card title="Bot links" actions={onNew === null ? null : <Button variant="secondary" size="sm" onClick={onNew}>New link</Button>}>
      {page.links.length === 0 ? (
        <p className="lw-partners-muted">The bot gets its default link when it goes live.</p>
      ) : (
        <table className="lw-partners-table" aria-label="Bot links">
          <thead>
            <tr>
              <th>Name</th>
              <th>Address</th>
              <th>Opens</th>
              <th>New users</th>
            </tr>
          </thead>
          <tbody>
            {page.links.map((l) => {
              const url = l.urls[0]?.url ?? null;
              return (
                <tr key={l.id}>
                  <td>
                    <span className="lw-partners-stack">
                      <span>
                        {l.name} {l.isDefault ? <Badge>Default</Badge> : null}
                      </span>
                      <small>c{l.code}</small>
                    </span>
                  </td>
                  <td>
                    {url === null ? (
                      <span className="lw-partners-muted">Live once the bot is active</span>
                    ) : (
                      <span className="lw-partners-address">
                        <code className="lw-partners-mono">{url}</code>
                        <CopyButton text={url} label="Copy" />
                      </span>
                    )}
                  </td>
                  <td>{count(l.opens)}</td>
                  <td>{count(l.newUsers)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Head({ bot }: { bot: BotWire }): ReactNode {
  return (
    <div className="lw-partners-bot-head">
      {bot.username !== null ? (
        <span className="lw-partners-address">
          @{bot.username}
          <CopyButton text={`@${bot.username}`} label={`Copy @${bot.username}`} />
        </span>
      ) : (
        <span className="lw-partners-muted">suggested @{bot.suggestedUsername}</span>
      )}
      <BotState bot={bot} />
      {bot.link !== null ? <Badge>c{bot.link.code}</Badge> : null}
      <span className="lw-partners-muted">Since {shortDay(bot.activatedAt ?? bot.createdAt)}</span>
    </div>
  );
}

export interface BotPanelProps {
  id: string;
  level?: 1 | 2;
  onBack?: () => void;
}

/** One bot, for the partner console and the Bots tab of the operator. */
export function BotPanel({ id, level = 1, onBack }: BotPanelProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [range, setRange] = useState<ConsoleRange>(partnerRange(null));
  const [dialog, setDialog] = useState<'edit' | 'link' | 'checklist' | null>(null);
  const read = usePoll((signal) => client.get<BotPageView>(scope.path(`/bots/${id}`), { range }, signal), 60_000, { key: `${scope.path('')}:${id}:${range}` });
  const page = read.data;
  if (page === undefined) return read.error !== null ? <Alert tone="error">{read.error.message}</Alert> : null;
  const bot = page.bot;
  const write = scope.canWrite('links.write');
  const editable = write && bot.pendingEdit === null && (bot.editMode === 'direct' || bot.editMode === 'request');
  const done = (): void => {
    setDialog(null);
    read.refresh();
  };
  const actions = (
    <>
      {onBack !== undefined ? (
        <Button variant="ghost" onClick={onBack}>
          All bots
        </Button>
      ) : null}
      {bot.state === 'active' ? (
        <Button variant="secondary" onClick={() => setDialog('checklist')}>
          BotFather
        </Button>
      ) : null}
      {editable ? (
        <Button variant="secondary" onClick={() => setDialog('edit')}>
          Edit
        </Button>
      ) : null}
    </>
  );
  return (
    <div className="lw-partners-bot-page">
      <PanelHead level={level} title={bot.name} record actions={actions} />
      <Head bot={bot} />
      {bot.pendingEdit !== null ? <Alert tone="info">{`An edit waits for review: ${bot.pendingEdit.name}.`}</Alert> : null}
      <div className="lw-partners-bot-grid">
        <div className="lw-partners-fieldset">
          <Readers page={page} />
          <LinkFigures page={page} range={range} onRange={setRange} />
          <UsersPerDay page={page} />
          <BotLinks page={page} onNew={write && bot.state === 'active' ? () => setDialog('link') : null} />
        </div>
        <ChatPreview name={bot.name} card={{ image: null, artTitle: bot.name, text: bot.welcomeText, button: bot.welcomeButton, video: bot.art?.kind === 'upload' && bot.art.media === 'video' }} />
      </div>
      {dialog === 'edit' ? <BotRequestDialog bot={bot} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog === 'link' ? <NewLinkDialog bot={bot} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog === 'checklist' ? <BotChecklistDialog bot={bot} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

export default function PartnerBot(): ReactNode {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  return <BotPanel id={id} onBack={() => void navigate('/links/bots')} />;
}

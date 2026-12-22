/** @jsxImportSource react */
// The page of one link, opened from a row of the Links grid: the chips, the counters and the link
// strip over one range, then the cards of users, conversion, daily, geo and payments, each over its
// own range. A landing link adds its landing section; a bot link adds the card of its bot, with
// the figures of the bot over the range of the page.
import { BarList, type ConsoleRange, RangeSelect, StatStrip, useConsole, usePoll } from '@launchwrighthq/console/react';
import { StackedBars, TimeSeries } from '@launchwrighthq/console/react/charts';
import { Alert, Badge, Button, Card, EmptyState, ListSkeleton, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { BotWire } from '../../http/bots-schema.mts';
import type { LinkPageView } from '../../http/link-page.mts';
import type { OverviewSection, OverviewView } from '../../http/overview.mts';
import { BotCell, BotState } from './bot-parts.tsx';
import { count, FIRST_RANGE, money, PARTNER_RANGES, partnerRange, shortDay, shows, useOverviewPart } from './figures.tsx';
import { LandingSection } from './landing-link.tsx';
import { FirstAddress } from './link-addresses.tsx';
import { Tile } from './overview-widgets.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';

const KINDS: Record<LinkPageView['link']['kind'], string> = { direct: 'Direct link', landing: 'Landing link', bot: 'Bot link' };

const share = (n: number, of: number): string => (of === 0 ? '-' : `${Math.round((n / of) * 100)}%`);

function Chips({ link }: { link: LinkPageView['link'] }): ReactNode {
  return (
    <span className="lw-partners-chips" role="list" aria-label="Link facts">
      <Badge>{KINDS[link.kind]}</Badge>
      <Badge>{`c${link.code}`}</Badge>
      {link.offer !== null ? <Badge tone="info">{`Offer ${link.offer.kind}, ${link.offer.taken}${link.offer.limit === null ? '' : ` of ${link.offer.limit}`} taken`}</Badge> : null}
      {link.tags.map((t) => (
        <Badge key={t.id}>{t.name}</Badge>
      ))}
      {link.archivedAt !== null ? <Badge tone="error">Deleted</Badge> : null}
      <Badge>{`Created ${shortDay(link.createdAt)}`}</Badge>
    </span>
  );
}

/** The link strip: where the link lands with its first address, then the users who engaged on day 0, the next day and later. */
function Strip({ link, strip }: Pick<LinkPageView, 'link' | 'strip'>): ReactNode {
  const lands = strip.landsOn;
  const place = [lands.label, lands.title, lands.position !== null ? `from ${lands.position}` : null].filter((p) => p !== null).join(', ');
  return (
    <ol className="lw-partners-tiles" aria-label="Link strip">
      <li className="lw-partners-tile">
        <span className="lw-partners-tile-label">Lands on</span>
        <span className="lw-partners-tile-value">{place}</span>
        <FirstAddress link={link} />
      </li>
      <li className="lw-partners-tile">
        <span className="lw-partners-tile-label">Engaged on day 0</span>
        <span className="lw-partners-tile-value">{count(strip.day0)}</span>
        <small>{`${share(strip.day0, strip.registered)} of ${count(strip.registered)} new users`}</small>
      </li>
      <li className="lw-partners-tile">
        <span className="lw-partners-tile-label">Next day</span>
        <span className="lw-partners-tile-value">{count(strip.nextDay)}</span>
        <small>{share(strip.nextDay, strip.registered)}</small>
      </li>
      <li className="lw-partners-tile">
        <span className="lw-partners-tile-label">Returned</span>
        <span className="lw-partners-tile-value">{count(strip.returned)}</span>
        <small>{share(strip.returned, strip.registered)}</small>
      </li>
    </ol>
  );
}

/** The part of `GET /bots/:id` that the bot card reads. */
interface BotPart {
  bot: BotWire;
  figures: BotWire['figures'];
}

/** The bot of a bot link: its avatar, its username with copy, its state with the reason, and its figures over `range`. */
function BotCard({ botId, range }: { botId: string | null; range: ConsoleRange }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const read = usePoll((signal) => client.get<BotPart>(scope.path(`/bots/${botId ?? ''}`), { range }, signal), 60_000, { key: `${scope.path('')}:bot:${botId ?? ''}:${range}`, skip: botId === null });
  const body =
    botId === null ? (
      <EmptyState title="No bot" description="The bot of this link was deleted." />
    ) : read.error !== null ? (
      <Alert tone="error" action={<Button variant="ghost" size="sm" onClick={read.refresh}>Retry</Button>}>
        The bot did not load.
      </Alert>
    ) : read.data === undefined ? (
      <ListSkeleton rows={2} />
    ) : (
      <>
        <div className="lw-partners-bot-head">
          <BotCell name={read.data.bot.name} username={read.data.bot.username} suggested={read.data.bot.suggestedUsername} />
          <BotState bot={read.data.bot} />
        </div>
        <div className="lw-partners-tiles" role="group" aria-label="Bot figures">
          <Tile label="Starts" value={count(read.data.figures.starts)} />
          <Tile label="Opens" value={count(read.data.figures.opens)} />
          <Tile label="Registered" value={count(read.data.figures.registered)} />
        </div>
      </>
    );
  return <Card title="Bot">{body}</Card>;
}

/** A card of the link page with its own range. The body gets the part of `GET /overview` for the link. A part that `hidden` names shows no card. */
function LinkCard({ title, section, link, hidden, children }: { title: string; section: OverviewSection; link: string; hidden?: (data: OverviewView) => boolean; children: (data: OverviewView) => ReactNode }): ReactNode {
  const [range, setRange] = useState<ConsoleRange>(FIRST_RANGE);
  const part = useOverviewPart(section, range, link);
  if (part.data !== undefined && hidden?.(part.data) === true) return null;
  const body =
    part.error !== null ? (
      <Alert tone="error" action={<Button variant="ghost" size="sm" onClick={part.refresh}>Retry</Button>}>
        {`${title} did not load.`}
      </Alert>
    ) : part.data === undefined ? (
      <ListSkeleton rows={4} />
    ) : (
      children(part.data)
    );
  return (
    <Card title={title} refreshing={part.loading && part.data !== undefined} actions={<RangeSelect variant="ghost" label={`Range of ${title}`} ranges={PARTNER_RANGES} value={range} onChange={(r) => setRange(partnerRange(r))} />}>
      {body}
    </Card>
  );
}

function UsersBody(data: OverviewView): ReactNode {
  const rows = (data.active ?? []).map((d) => ({ at: d.day, new: d.new, returning: d.returning }));
  if (rows.length === 0) return <EmptyState title="No users in this range" />;
  return (
    <StackedBars
      label="Users of the link per UTC day"
      rows={rows}
      series={[
        { key: 'new', label: 'New' },
        { key: 'returning', label: 'Returning' },
      ]}
      formatTime={(at) => shortDay(String(at))}
    />
  );
}

function ConversionBody({ data }: { data: OverviewView }): ReactNode {
  const [picked, setPicked] = useState<string | null>(null);
  const funnels = data.funnels ?? [];
  const funnel = funnels.find((f) => f.name === picked) ?? funnels[0];
  if (funnel === undefined) return <EmptyState title="No funnel" />;
  const first = funnel.steps[0]?.people ?? 0;
  return (
    <>
      {funnels.length > 1 ? <ToggleGroup label="Funnel" value={funnel.name} onChange={setPicked} items={funnels.map((f) => ({ value: f.name, label: f.label }))} /> : null}
      <BarList label={`${funnel.label} funnel of the link`} expanded rows={funnel.steps.map((s) => ({ key: s.key, label: s.label, value: s.people, share: first === 0 ? null : s.people / first }))} />
    </>
  );
}

function DailyBody(data: OverviewView): ReactNode {
  const rows = (data.daily ?? []).map((d) => ({ at: d.day, registered: d.registered, goalMet: d.goalMet, paidFirst: d.paidFirst ?? null }));
  if (rows.length === 0) return <EmptyState title="No sign-ups in this range" />;
  return (
    <TimeSeries
      label="Conversions of the link per UTC day"
      rows={rows}
      series={[
        { key: 'registered', label: 'Registered' },
        { key: 'goalMet', label: 'Goal met' },
        ...(shows(data.daily, 'paidFirst') ? [{ key: 'paidFirst', label: 'Paid first' }] : []),
      ]}
      formatTime={(at) => shortDay(String(at))}
    />
  );
}

function GeoBody(data: OverviewView): ReactNode {
  const rows = data.geo ?? [];
  const total = rows.reduce((n, r) => n + r.users, 0);
  if (rows.length === 0) return <EmptyState title="No countries in this range" />;
  return <BarList label="Countries of the link" rows={rows.map((r) => ({ key: r.country ?? 'unknown', label: r.country ?? 'Unknown', value: r.users, share: total === 0 ? null : r.users / total }))} formatValue={count} />;
}

function PaymentsBody(data: OverviewView): ReactNode {
  const days = data.payments?.days ?? [];
  const rows = days.map((d) => ({ at: d.day, revenue: d.revenueMinor ?? null, earned: d.earnedMinor ?? null }));
  if (rows.length === 0) return <EmptyState title="No payments in this range" />;
  return (
    <TimeSeries
      label="Payments of the link per UTC day"
      rows={rows}
      series={[
        { key: 'revenue', label: 'Net revenue' },
        ...(shows(days, 'earnedMinor') ? [{ key: 'earned', label: 'Earned' }] : []),
      ]}
      formatValue={(n) => money(n, data.currency)}
      formatTime={(at) => shortDay(String(at))}
    />
  );
}

/** The page of one link. `onBack` returns to the grid. */
export function LinkPage({ id, onBack, level = 1 }: { id: string; onBack: () => void; level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [range, setRange] = useState<ConsoleRange>(FIRST_RANGE);
  const query = { range };
  const page = usePoll((signal) => client.get<LinkPageView>(scope.path(`/links/${id}/page`), query, signal), 60_000, { key: `${scope.path('')}:${id}:${range}` });
  const back = (
    <Button variant="ghost" size="sm" onClick={onBack}>
      All links
    </Button>
  );
  if (page.error !== null) {
    return (
      <>
        <PanelHead level={level} title="Link" record actions={back} />
        <Alert tone="error" action={<Button variant="ghost" size="sm" onClick={page.refresh}>Retry</Button>}>
          The link did not load.
        </Alert>
      </>
    );
  }
  const data = page.data;
  if (data === undefined) return <ListSkeleton rows={6} />;
  const { link, counters } = data;
  return (
    <section className="lw-partners-stack" style={{ gap: 16 }} aria-label={`Link ${link.name}`}>
      <PanelHead
        level={level}
        title={link.name}
        record
        status={<Chips link={link} />}
        actions={
          <>
            <RangeSelect variant="ghost" label="Range of the counters" ranges={PARTNER_RANGES} value={range} onChange={(r) => setRange(partnerRange(r))} />
            {back}
          </>
        }
      />
      <StatStrip
        label="Counters"
        cells={[
          { key: 'new', label: 'New users', value: count(counters.newUsers) },
          { key: 'returning', label: 'Returning users', value: count(counters.returningUsers) },
          ...(counters.earnedMinor !== undefined ? [{ key: 'earned', label: 'Earned', value: money(counters.earnedMinor, data.currency), hint: 'on the users of this link' }] : []),
        ]}
      />
      <Strip link={link} strip={data.strip} />
      {link.kind === 'landing' ? <LandingSection linkId={id} /> : null}
      {link.kind === 'bot' ? <BotCard botId={data.botId} range={range} /> : null}
      <LinkCard title="Users" section="active" link={id}>
        {UsersBody}
      </LinkCard>
      <LinkCard title="Conversion" section="funnels" link={id}>
        {(d) => <ConversionBody data={d} />}
      </LinkCard>
      <LinkCard title="Daily" section="daily" link={id}>
        {DailyBody}
      </LinkCard>
      <LinkCard title="Geo" section="geo" link={id}>
        {GeoBody}
      </LinkCard>
      <LinkCard title="Payments" section="payments" link={id} hidden={(d) => d.payments === undefined}>
        {PaymentsBody}
      </LinkCard>
    </section>
  );
}

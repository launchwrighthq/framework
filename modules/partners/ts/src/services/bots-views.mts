// The reads of the bot pages: the figures of each bot (readers who started it, opens and new users
// of its links), its open requests, its lease and its default link. The Bots tab, the bot page, the
// request review and the operator pool read them, for a partner and for an operator alike.
import type { Db } from '@launchwrighthq/db';
import { and, count, eq, gte, inArray, isNotNull, lt, type SQL, sql } from 'drizzle-orm';
import { botLinks, botReaders, type BotState, facts, type LinkRow, links, type PartnerBotRow } from '../schema.mts';
import { botLinkUrls, type BotLinkUrl } from './bot-links.mts';
import type { BotManagerPort, LeaseView } from './bots-manager.mts';
import { type BotFace, editModeOf, faceOf } from './bots-rules.mts';
import type { Window } from './facts-range.mts';

export interface BotFigures {
  /** Readers who started the bot in the window. */
  starts: number;
  /** Readers who block the bot now. */
  blocked: number;
  /** Opens and new users of the links of the bot in the window. */
  opens: number;
  registered: number;
}

const EMPTY: BotFigures = { starts: 0, blocked: 0, opens: 0, registered: 0 };

const inWindow = (column: typeof facts.createdAt | typeof botReaders.firstStartedAt, w: Window): SQL | undefined =>
  and(w.from === null ? undefined : gte(column, w.from), w.to === null ? undefined : lt(column, w.to));

/** The figures of each bot in a window, by bot id. */
export async function botFigures(db: Db, botIds: readonly string[], w: Window): Promise<Map<string, BotFigures>> {
  const out = new Map<string, BotFigures>(botIds.map((id) => [id, { ...EMPTY }]));
  if (botIds.length === 0) return out;
  const ids = [...botIds];
  const [readers, linked] = await Promise.all([
    db
      .select({
        bot: botReaders.botId,
        starts: sql<number>`(count(*) filter (where ${and(isNotNull(botReaders.firstStartedAt), inWindow(botReaders.firstStartedAt, w)) ?? sql`true`}))::int`,
        blocked: sql<number>`(count(*) filter (where ${botReaders.blockedAt} is not null))::int`,
      })
      .from(botReaders)
      .where(inArray(botReaders.botId, ids))
      .groupBy(botReaders.botId),
    db
      .select({
        bot: botLinks.botId,
        opens: sql<number>`(count(*) filter (where ${facts.kind} = 'link.clicked'))::int`,
        registered: sql<number>`(count(*) filter (where ${facts.kind} = 'user.registered'))::int`,
      })
      .from(facts)
      .innerJoin(botLinks, eq(botLinks.linkId, facts.linkId))
      .where(and(inArray(botLinks.botId, ids), inArray(facts.kind, ['link.clicked', 'user.registered']), inWindow(facts.createdAt, w)))
      .groupBy(botLinks.botId),
  ]);
  for (const r of readers) Object.assign(out.get(r.bot) ?? {}, { starts: Number(r.starts), blocked: Number(r.blocked) });
  for (const r of linked) Object.assign(out.get(r.bot) ?? {}, { opens: Number(r.opens), registered: Number(r.registered) });
  return out;
}

/** The people of the links of a bot in a window. */
export interface BotPeople {
  /** People who paid for the first time. */
  paying: number;
  /** People who started their first content item (`content.started_first`). */
  playedFirst: number;
}

/** The people of a set of links who paid first and who started their first content in the window. */
export async function botPeople(db: Db, partnerId: string, linkIds: readonly string[], w: Window): Promise<BotPeople> {
  if (linkIds.length === 0) return { paying: 0, playedFirst: 0 };
  const people = (kind: string): SQL<number> => sql<number>`(count(distinct ${facts.userId}) filter (where ${facts.kind} = ${kind}))::int`;
  const [row] = await db
    .select({ paying: people('user.paid_first'), playedFirst: people('content.started_first') })
    .from(facts)
    .where(and(eq(facts.partnerId, partnerId), inArray(facts.linkId, [...linkIds]), inArray(facts.kind, ['user.paid_first', 'content.started_first']), inWindow(facts.createdAt, w)));
  return { paying: Number(row?.paying ?? 0), playedFirst: Number(row?.playedFirst ?? 0) };
}

/** The number of readers of a bot over all time. */
export async function readersOf(db: Db, botId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(botReaders).where(eq(botReaders.botId, botId));
  return row?.n ?? 0;
}

/** The open request of a bot, from the pending requests of its partner. */
export interface OpenBotRequest {
  id: string;
  kind: string;
  payload: unknown;
}

/** One bot as the pages draw it. */
export interface BotView {
  id: string;
  name: string;
  state: BotState;
  reason: string | null;
  suggestedUsername: string;
  username: string | null;
  telegramBotId: string | null;
  welcomeText: string | null;
  welcomeButton: string | null;
  art: BotFace['art'];
  note: string | null;
  editMode: 'direct' | 'request' | 'locked' | null;
  /** The open request that files the bot, while it waits for review. */
  requestId: string | null;
  /** The open edit of a live bot, with the whole proposed face. */
  pendingEdit: (BotFace & { requestId: string }) | null;
  /** The default link with its addresses, once the link step made it. */
  link: { id: string; code: number; urls: BotLinkUrl[] } | null;
  figures: BotFigures;
  createdAt: string;
  activatedAt: string | null;
  deletedAt: string | null;
}

export function botView(b: PartnerBotRow, extra: { open: readonly OpenBotRequest[]; link: LinkRow | null; figures?: BotFigures }): BotView {
  const filed = extra.open.find((r) => r.kind === 'partners.bot');
  const edit = extra.open.find((r) => r.kind === 'partners.bot_update');
  const proposed = edit === undefined ? null : ((edit.payload as { face?: BotFace }).face ?? null);
  return {
    id: b.id,
    state: b.state as BotState,
    reason: b.reason,
    suggestedUsername: b.suggestedUsername,
    username: b.username,
    telegramBotId: b.telegramBotId,
    ...faceOf(b),
    note: b.note,
    editMode: editModeOf(b),
    requestId: b.state === 'requested' ? (filed?.id ?? null) : null,
    pendingEdit: edit === undefined || proposed === null ? null : { ...proposed, requestId: edit.id },
    link: extra.link === null ? null : { id: extra.link.id, code: extra.link.code, urls: botLinkUrls(b.state === 'active' ? b.username : null, extra.link.token, { isDefault: true }) },
    figures: extra.figures ?? { ...EMPTY },
    createdAt: b.createdAt.toISOString(),
    activatedAt: b.activatedAt?.toISOString() ?? null,
    deletedAt: b.deletedAt?.toISOString() ?? null,
  };
}

/** The default links of bots, by link id. */
export async function defaultLinks(db: Db, bots: readonly PartnerBotRow[]): Promise<Map<string, LinkRow>> {
  const ids = bots.flatMap((b) => (b.linkId === null ? [] : [b.linkId]));
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(links).where(inArray(links.id, ids));
  return new Map(rows.map((l) => [l.id, l]));
}

/** The lease of a bot as the operator reads it: its state, the Telegram account creating it, and its steps. */
export interface LeaseInfo {
  state: string;
  creatingBy: string | null;
  steps: LeaseView['steps'];
  botId: string | null;
}

export async function leaseInfo(port: BotManagerPort | undefined, bot: PartnerBotRow): Promise<LeaseInfo | null> {
  if (port === undefined || bot.leaseId === null) return null;
  const lease = await port.lease(bot.leaseId);
  if (lease === undefined) return null;
  return { state: lease.state, creatingBy: lease.creatingBy === null ? null : String(lease.creatingBy), steps: lease.steps, botId: lease.botId === null ? null : String(lease.botId) };
}

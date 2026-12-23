// The links of kind `bot`. Each opens one partner bot: its start payload is the referral token of
// the link, so `t.me/<bot>?start=<token>` opens the chat and `?startapp=<token>` the Mini App. A bot
// gets its default link in the link step of activation; a partner adds more inside the link cap.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { type LinkService, parseStartPayload } from '@launchwrighthq/referrals';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { botLinks, type LinkRow, links, type PartnerBotRow, partnerBots, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { insertLink } from './links.mts';
import { botFaces, type FaceKind } from './links-addresses.mts';
import { checkLinkName, LINK_NAME_MAX, lockPartner } from './links-rules.mts';

/** `start` opens the chat, `startapp` the Mini App, `bare` is the address of the bot alone, on its default link. */
export type BotLinkUrlKind = 'start' | 'startapp' | 'bare';

export interface BotLinkUrl {
  kind: BotLinkUrlKind;
  url: string;
}

export interface BotLinkDeps {
  referrals: LinkService;
  audit: () => AuditLog;
  /** The most live links of a partner: the cap of the Links page. */
  linkCap: (partner: PartnerRow) => number;
  /** The token prefix of `referrals`, which a start payload carries. */
  tokenPrefix: string;
  clock?: Clock;
}

const URL_KINDS: ReadonlyArray<readonly [BotLinkUrlKind, FaceKind]> = [
  ['start', 'bot'],
  ['startapp', 'miniapp'],
  ['bare', 'botBare'],
];

/** The addresses of a bot link, the chat first. Empty until Telegram holds the bot, as the username is unknown. */
export function botLinkUrls(username: string | null, token: string, opts: { isDefault: boolean }): BotLinkUrl[] {
  const faces = botFaces(username, token, opts);
  return URL_KINDS.flatMap(([kind, face]) => faces.filter((f) => f.kind === face).map((f) => ({ kind, url: f.url })));
}

export class BotLinkService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: BotLinkDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The links of a bot, deleted ones too: the default link first, then by code. */
  async linksOf(bot: Pick<PartnerBotRow, 'id' | 'linkId'>, db: Db = this.db): Promise<LinkRow[]> {
    const rows = await db
      .select({ link: links })
      .from(botLinks)
      .innerJoin(links, eq(links.id, botLinks.linkId))
      .where(eq(botLinks.botId, bot.id))
      .orderBy(asc(links.code));
    const out = rows.map((r) => r.link);
    return [...out.filter((l) => l.id === bot.linkId), ...out.filter((l) => l.id !== bot.linkId)];
  }

  /** The ids of the links of a bot: the bot filter of the Overview narrows to them. */
  async linkIdsOf(partnerId: string, botId: string, db: Db = this.db): Promise<string[]> {
    const rows = await db
      .select({ id: botLinks.linkId })
      .from(botLinks)
      .innerJoin(partnerBots, eq(partnerBots.id, botLinks.botId))
      .where(and(eq(botLinks.botId, botId), eq(partnerBots.partnerId, partnerId)));
    return rows.map((r) => r.id);
  }

  /** The bot of each link, by link id, for the links that open a bot. */
  async botsOf(linkIds: readonly string[], db: Db = this.db): Promise<Map<string, PartnerBotRow>> {
    if (linkIds.length === 0) return new Map();
    const rows = await db
      .select({ linkId: botLinks.linkId, bot: partnerBots })
      .from(botLinks)
      .innerJoin(partnerBots, eq(partnerBots.id, botLinks.botId))
      .where(inArray(botLinks.linkId, [...linkIds]));
    return new Map(rows.map((r) => [r.linkId, r.bot]));
  }

  /**
   * A new link of kind `bot` with the next code, inside the link cap, and its row in `bot_links`.
   * With `asDefault`, the bot takes it as its default link in the same transaction, only while it
   * has none: a second run of the link step finds the link and writes nothing.
   */
  async create(partner: PartnerRow, bot: PartnerBotRow, input: { name: string; asDefault?: boolean }, actor: Actor, opts: WriteOptions = {}): Promise<LinkRow> {
    if (bot.partnerId !== partner.id) throw partnerError(404, 'partners.bot.unknown', `No bot ${bot.id}.`, { bot: bot.id });
    if (bot.state === 'deleted') throw partnerError(409, 'partners.bot.deleted', 'A deleted bot gets no new link.', { bot: bot.id });
    const name = checkLinkName(input.name.slice(0, LINK_NAME_MAX));
    return (opts.tx ?? this.db).transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      if (input.asDefault === true) {
        const [held] = await tx.select({ linkId: partnerBots.linkId }).from(partnerBots).where(eq(partnerBots.id, bot.id));
        if (held?.linkId != null) return (await tx.select().from(links).where(eq(links.id, held.linkId)))[0] as LinkRow;
      }
      const link = await insertLink(tx, { referrals: this.deps.referrals, capOf: this.deps.linkCap }, partner, { kind: 'bot', name }, actor);
      await tx.insert(botLinks).values({ tenantId: partner.tenantId, linkId: link.id, botId: bot.id });
      if (input.asDefault === true) {
        const set = await tx
          .update(partnerBots)
          .set({ linkId: link.id, updatedAt: this.now() })
          .where(and(eq(partnerBots.id, bot.id), isNull(partnerBots.linkId)))
          .returning({ id: partnerBots.id });
        if (set.length === 0) throw partnerError(409, 'partners.bot.moved', 'The bot took a default link meanwhile.', { bot: bot.id });
      }
      await this.deps.audit().record(
        { actor, action: 'partners.link.create', entity: 'partners.link', entityId: link.id, before: null, after: { code: link.code, name, kind: 'bot', bot: bot.id, default: input.asDefault === true }, tenantId: partner.tenantId },
        { tx },
      );
      return link;
    });
  }

  /** The link of a bot that a start payload names, or null for any other payload. */
  async ofPayload(botId: string, payload: string, db: Db = this.db): Promise<LinkRow | null> {
    const named = parseStartPayload(payload, this.deps.tokenPrefix);
    if (named === null) return null;
    const [row] = await db
      .select({ link: links })
      .from(botLinks)
      .innerJoin(links, eq(links.id, botLinks.linkId))
      .where(and(eq(botLinks.botId, botId), eq(links.token, named.token)))
      .limit(1);
    return row?.link ?? null;
  }
}

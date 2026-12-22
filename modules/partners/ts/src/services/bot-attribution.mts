// The readers of a partner bot and what they bring. A `/start` records the reader once per bot:
// the first start payload that names a bot link wins the link of the row, and the first start
// writes the fact `bot.started` once per reader and lease. A Mini App launch of the reader through
// the bot gives the link of the row, else the default link of the bot, until an app user is known.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { parseStartPayload, writeStartPayload } from '@launchwrighthq/referrals';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { botReaders, facts, links, type PartnerBotRow, partnerBots } from '../schema.mts';
import type { BotLinkService } from './bot-links.mts';
import type { FactService } from './facts.mts';

/** A `/start` in the bot of an active lease, as the manager gives it. */
export interface BotStart {
  /** The Telegram user. */
  userId: number;
  payload: string;
}

/** A Mini App launch through a managed bot. */
export interface BotLaunch {
  tgUserId: number;
  /** The app user, once the launch signed in. */
  userId: string | null;
  /** The `startapp` value of the launch, or ''. */
  payload: string;
}

/** The link that a launch opens. */
export interface LaunchedLink {
  /** The start payload of the link, for referral capture. */
  payload: string;
  linkId: string;
  /** False for a launch after the first one of an app user: the link opens and nothing is captured. */
  capture: boolean;
}

export interface BotAttributionDeps {
  links: BotLinkService;
  facts: FactService;
  tokenPrefix: string;
  stamp?: (partnerId: string) => Promise<void>;
  clock?: Clock;
}

/** The fact subject of a start: the lease, then the reader while no app user is known. */
export const startSubject = (botId: string, tgUserId: string): string => `b:${botId}:${tgUserId}`;

export class BotAttributionService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: BotAttributionDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The partner bot that a lease of owner kind `partner` names, or null. */
  async botOfLease(ownerId: string, db: Db = this.db): Promise<PartnerBotRow | null> {
    const [row] = await db.select().from(partnerBots).where(eq(partnerBots.id, ownerId));
    return row ?? null;
  }

  /** The active partner bot of a Telegram bot in a tenant, or null. */
  async activeOf(tenantId: string, telegramBotId: string): Promise<PartnerBotRow | null> {
    const [row] = await this.db
      .select()
      .from(partnerBots)
      .where(and(eq(partnerBots.tenantId, tenantId), eq(partnerBots.telegramBotId, telegramBotId), eq(partnerBots.state, 'active')))
      .limit(1);
    return row ?? null;
  }

  /**
   * Records a `/start` of a reader. The first one writes the row and the fact `bot.started`, in one
   * transaction; a later one moves the time, clears a block and keeps the first link. It moves the
   * click id only when it names that link. Gives true for
   * the first start. A bot that is not active records nothing.
   */
  async start(bot: PartnerBotRow, start: BotStart): Promise<boolean> {
    if (bot.state !== 'active') return false;
    const tg = String(start.userId);
    const link = start.payload === '' ? null : await this.deps.links.ofPayload(bot.id, start.payload);
    const clickId = link === null ? null : (parseStartPayload(start.payload, this.deps.tokenPrefix)?.clickId ?? null);
    const now = this.now();
    const first = await this.db.transaction(async (tx) => {
      const made = await tx
        .insert(botReaders)
        .values({ tenantId: bot.tenantId, botId: bot.id, tgUserId: tg, linkId: link?.id ?? null, clickId, firstStartedAt: now, lastStartedAt: now })
        .onConflictDoNothing()
        .returning({ id: botReaders.id });
      let isFirst = made.length > 0;
      if (!isFirst) {
        const late = await tx
          .update(botReaders)
          .set({ firstStartedAt: now })
          .where(and(eq(botReaders.botId, bot.id), eq(botReaders.tgUserId, tg), isNull(botReaders.firstStartedAt)))
          .returning({ id: botReaders.id });
        isFirst = late.length > 0;
        await tx
          .update(botReaders)
          .set({ lastStartedAt: now, blockedAt: null, linkId: sql`coalesce(${botReaders.linkId}, ${link?.id ?? null}::uuid)`, clickId: sql`case when ${clickId}::text is not null and coalesce(${botReaders.linkId}, ${link?.id ?? null}::uuid) = ${link?.id ?? null}::uuid then ${clickId}::text else ${botReaders.clickId} end` })
          .where(and(eq(botReaders.botId, bot.id), eq(botReaders.tgUserId, tg)));
      }
      if (isFirst) {
        await this.deps.facts.record(
          { tenantId: bot.tenantId, partnerId: bot.partnerId, userId: null, kind: 'bot.started', subject: startSubject(bot.id, tg), linkId: link?.id ?? bot.linkId, payload: { bot: bot.id }, at: now },
          { tx },
        );
      }
      return isFirst;
    });
    if (first) await this.deps.stamp?.(bot.partnerId);
    return first;
  }

  /** A reader blocked the bot (`kicked`), or came back (`member`). A reader with no row has nothing to mark. */
  async membership(bot: PartnerBotRow, change: { userId: number; status: 'kicked' | 'member' }): Promise<void> {
    await this.db
      .update(botReaders)
      .set({ blockedAt: change.status === 'kicked' ? this.now() : null })
      .where(and(eq(botReaders.botId, bot.id), eq(botReaders.tgUserId, String(change.userId))));
  }

  /**
   * A Mini App launch through the active partner bot of `telegramBotId`. A launch whose payload
   * names a bot link records it, with its click id, on the row while the row has none. A launch with
   * an app user gives the reader's `bot.started` fact that user. The first launch, and each one until
   * an app user is known, gives the link of the row to capture, else the default link of the bot, so
   * a capture that fails gets another try. A later launch gives the link that it names, else null, as
   * does a bot that serves no partner.
   */
  async launch(tenantId: string, telegramBotId: string, launch: BotLaunch): Promise<LaunchedLink | null> {
    const bot = await this.activeOf(tenantId, telegramBotId);
    if (bot === null) return null;
    const named = launch.payload === '' ? null : await this.deps.links.ofPayload(bot.id, launch.payload);
    const start = named === null ? null : parseStartPayload(launch.payload, this.deps.tokenPrefix);
    return this.db.transaction(async (tx) => {
      const { reader, capture } = await this.recordLaunch(tx, bot, launch, { linkId: named?.id ?? null, clickId: start?.clickId ?? null });
      if (!capture) return named === null || start === null ? null : { payload: writeStartPayload(start), linkId: named.id, capture };
      const linkId = reader.linkId ?? bot.linkId;
      if (linkId === null) return null;
      const clickId = reader.clickId === null ? {} : { clickId: reader.clickId };
      if (start !== null && linkId === named?.id) return { payload: writeStartPayload({ ...clickId, ...start }), linkId, capture };
      const [link] = await tx.select({ token: links.token }).from(links).where(eq(links.id, linkId));
      return link === undefined ? null : { payload: writeStartPayload({ token: link.token, ...clickId }), linkId, capture };
    });
  }

  /** Writes a launch on the row of the reader. `capture`: the first launch, or no app user is known yet. */
  protected async recordLaunch(tx: Db, bot: PartnerBotRow, launch: BotLaunch, named: { linkId: string | null; clickId: string | null }): Promise<{ reader: typeof botReaders.$inferSelect; capture: boolean }> {
    const tg = String(launch.tgUserId);
    const mine = and(eq(botReaders.tenantId, bot.tenantId), eq(botReaders.botId, bot.id), eq(botReaders.tgUserId, tg));
    await tx.insert(botReaders).values({ tenantId: bot.tenantId, botId: bot.id, tgUserId: tg }).onConflictDoNothing();
    // The row lock makes a second launch of the reader wait, so one of the two is the first.
    const [before] = await tx.select().from(botReaders).where(mine).for('update');
    if (before === undefined) throw new LaunchwrightError('partners.bot.reader', `The reader row of bot ${bot.id} is gone.`, { context: { bot: bot.id } });
    const link = before.linkId === null ? { linkId: named.linkId, clickId: named.clickId ?? before.clickId } : {};
    const [after] = await tx
      .update(botReaders)
      .set({ ...link, userId: before.userId ?? launch.userId, launchedAt: before.launchedAt ?? this.now() })
      .where(mine)
      .returning();
    if (launch.userId !== null) {
      await tx
        .update(facts)
        .set({ userId: launch.userId })
        .where(and(eq(facts.tenantId, bot.tenantId), eq(facts.partnerId, bot.partnerId), eq(facts.kind, 'bot.started'), eq(facts.subject, startSubject(bot.id, tg)), isNull(facts.userId)));
    }
    return { reader: after ?? before, capture: before.launchedAt === null || (after?.userId ?? null) === null };
  }
}

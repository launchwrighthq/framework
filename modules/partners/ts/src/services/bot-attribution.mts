// The readers of a partner bot and what they bring. A `/start` records the reader once per bot:
// the first start payload that names a bot link wins the link of the row, and the first start
// writes the fact `bot.started` once per reader and lease. The first Mini App launch of the reader
// through the bot applies the link of the row, else the default link of the bot, once.
import type { Db } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { parseStartPayload } from '@launchwrighthq/referrals';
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
   * transaction; a later one moves the time, clears a block and keeps the first link. Gives true for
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
          .set({ lastStartedAt: now, blockedAt: null, linkId: sql`coalesce(${botReaders.linkId}, ${link?.id ?? null}::uuid)`, ...(clickId !== null ? { clickId } : {}) })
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
   * names a bot link records it on the row while the row has none. A launch with an app user gives
   * the reader's `bot.started` fact that user. The first launch gives the
   * start payload to capture: the link of the row, else the default link of the bot, with the click
   * id of the start. Every later launch gives null, as does a bot that serves no partner.
   */
  async launch(tenantId: string, telegramBotId: string, launch: BotLaunch): Promise<{ payload: string; linkId: string } | null> {
    const bot = await this.activeOf(tenantId, telegramBotId);
    if (bot === null) return null;
    const tg = String(launch.tgUserId);
    const named = launch.payload === '' ? null : await this.deps.links.ofPayload(bot.id, launch.payload);
    return this.db.transaction(async (tx) => {
      await tx
        .insert(botReaders)
        .values({ tenantId: bot.tenantId, botId: bot.id, tgUserId: tg, userId: launch.userId, linkId: named?.id ?? null })
        .onConflictDoNothing();
      await tx
        .update(botReaders)
        .set({ userId: sql`coalesce(${botReaders.userId}, ${launch.userId}::uuid)`, linkId: sql`coalesce(${botReaders.linkId}, ${named?.id ?? null}::uuid)` })
        .where(and(eq(botReaders.botId, bot.id), eq(botReaders.tgUserId, tg)));
      if (launch.userId !== null) {
        await tx
          .update(facts)
          .set({ userId: launch.userId })
          .where(and(eq(facts.partnerId, bot.partnerId), eq(facts.kind, 'bot.started'), eq(facts.subject, startSubject(bot.id, tg)), isNull(facts.userId)));
      }
      const [row] = await tx
        .update(botReaders)
        .set({ launchedAt: this.now() })
        .where(and(eq(botReaders.botId, bot.id), eq(botReaders.tgUserId, tg), isNull(botReaders.launchedAt)))
        .returning();
      if (row === undefined) return null;
      const linkId = row.linkId ?? bot.linkId;
      if (linkId === null) return null;
      const [link] = await tx.select({ token: links.token }).from(links).where(eq(links.id, linkId));
      if (link === undefined) return null;
      return { payload: row.clickId === null ? link.token : `${link.token}__c_${row.clickId}`, linkId };
    });
  }
}

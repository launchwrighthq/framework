// The users of each bot (table `telegram.users`): the runtime records the private chats that write
// to a bot, a project links a Telegram user to its app user, `page` reads them per tenant and bot,
// and `telegramRecipients` gives `notify` their chat ids.
import { type Db, DEFAULT_TENANT_ID, withTx, type WriteOptions } from '@launchwrighthq/db';
import { systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, gt, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { botUsers } from '../schema.mts';

/** One private chat that wrote to a bot. */
export interface SeenUser {
  botId: number;
  /** The tenant of the bot. Default: the default tenant. */
  tenantId?: string;
  tgUserId: number;
  chatId: number;
  locale?: string;
  /** The Telegram username without the @. */
  username?: string;
}

/** How the bot learned that it may write to a user. */
export type WriteAccessSource = 'message' | 'write_access_allowed' | 'miniapp' | 'member' | 'probe';

/** One user of a bot, as a page of the `users` audience reads it. */
export interface BotUserPageItem {
  tgUserId: number;
  chatId: number;
  locale: string | null;
}

/** The profile shape of `RecipientProfile` of `notify`. */
export interface TelegramRecipient {
  userId: string;
  locale?: string;
  addresses?: Record<string, string[]>;
}

/** The resolver shape of `RecipientResolver` of `notify`. */
export interface TelegramRecipientResolver {
  resolve(userIds: string[], ctx: { tenantId: string | null; channels: string[] }): Promise<TelegramRecipient[]>;
}

export class BotUserStore {
  /** The last locale written per bot and user, so an update with no change writes nothing. */
  private readonly written = new Map<string, string | null>();

  constructor(private readonly db: () => Db) {}

  /**
   * Adds the user of the bot, or updates its chat, locale and username. A private message proves
   * that the bot may write: the first one sets `writeAccessAt` (source `message`) and clears
   * `blockedAt`.
   */
  async record(user: SeenUser, at: Date = systemClock.date(), opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).record(user, at);
    const key = `${user.botId}:${user.tgUserId}`;
    const locale = user.locale ?? null;
    const username = user.username ?? null;
    const facts = `${locale ?? ''}|${username ?? ''}`;
    if (this.written.get(key) === facts) return;
    await this.db()
      .insert(botUsers)
      .values({ tenantId: user.tenantId ?? DEFAULT_TENANT_ID, botId: user.botId, tgUserId: user.tgUserId, chatId: user.chatId, locale, username, writeAccessAt: at, writeAccessSource: 'message' })
      .onConflictDoUpdate({
        target: [botUsers.botId, botUsers.tgUserId],
        set: {
          chatId: user.chatId,
          locale,
          username,
          writeAccessAt: sql`coalesce(${botUsers.writeAccessAt}, excluded.write_access_at)`,
          writeAccessSource: sql`coalesce(${botUsers.writeAccessSource}, excluded.write_access_source)`,
          blockedAt: null,
        },
      });
    this.written.set(key, facts);
  }

  /** Records that the bot may write to the user (the `allows_write_to_pm` of a Mini App, a `write_access_allowed` message, the probe). */
  async allowWrite(botId: number, tgUserId: number, source: WriteAccessSource, at: Date, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).allowWrite(botId, tgUserId, source, at);
    await this.db()
      .update(botUsers)
      .set({ writeAccessAt: at, writeAccessSource: source, blockedAt: null })
      .where(and(eq(botUsers.botId, botId), eq(botUsers.tgUserId, tgUserId)));
  }

  /** Records that the user blocked the bot. Null `at` clears it (the user started the bot again). */
  async setBlocked(botId: number, tgUserId: number, at: Date | null, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).setBlocked(botId, tgUserId, at);
    this.written.delete(`${botId}:${tgUserId}`);
    await this.db()
      .update(botUsers)
      .set({ blockedAt: at })
      .where(and(eq(botUsers.botId, botId), eq(botUsers.tgUserId, tgUserId)));
  }

  /** The users of a bot whose write access is unknown and who did not block it, by Telegram user id after `after`. */
  async unknownReach(botId: number, after: number | null, limit: number): Promise<Array<{ tgUserId: number; chatId: number }>> {
    const filters: SQL[] = [eq(botUsers.botId, botId), isNull(botUsers.writeAccessAt), isNull(botUsers.blockedAt)];
    if (after !== null) filters.push(gt(botUsers.tgUserId, after));
    return this.db()
      .select({ tgUserId: botUsers.tgUserId, chatId: botUsers.chatId })
      .from(botUsers)
      .where(and(...filters))
      .orderBy(asc(botUsers.tgUserId))
      .limit(limit);
  }

  /** One user of a bot by username, without the @ and without case. */
  async byUsername(botId: number, username: string): Promise<{ tgUserId: number; username: string | null } | undefined> {
    const [row] = await this.db()
      .select({ tgUserId: botUsers.tgUserId, username: botUsers.username })
      .from(botUsers)
      .where(and(eq(botUsers.botId, botId), eq(sql`lower(${botUsers.username})`, username.replace(/^@/, '').toLowerCase())))
      .limit(1);
    return row;
  }

  /** The row of one user of a bot. */
  async get(botId: number, tgUserId: number) {
    const [row] = await this.db()
      .select()
      .from(botUsers)
      .where(and(eq(botUsers.botId, botId), eq(botUsers.tgUserId, tgUserId)));
    return row;
  }

  /** Links a Telegram user of a bot to an app user id (for example the `auth` user id). Null unlinks. */
  async link(botId: number, tgUserId: number, userId: string | null, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).link(botId, tgUserId, userId);
    await this.db()
      .update(botUsers)
      .set({ userId })
      .where(and(eq(botUsers.botId, botId), eq(botUsers.tgUserId, tgUserId)));
  }

  /** The users of one bot in one tenant, by Telegram user id, after `after`, at most `limit`. */
  async page(scope: { tenantId: string; botId: number }, after: number | null, limit: number): Promise<BotUserPageItem[]> {
    const filters: SQL[] = [eq(botUsers.tenantId, scope.tenantId), eq(botUsers.botId, scope.botId)];
    if (after !== null) filters.push(gt(botUsers.tgUserId, after));
    return this.db()
      .select({ tgUserId: botUsers.tgUserId, chatId: botUsers.chatId, locale: botUsers.locale })
      .from(botUsers)
      .where(and(...filters))
      .orderBy(asc(botUsers.tgUserId))
      .limit(limit);
  }

  /** The chats of linked app users, oldest row first. With a tenant, only rows of that tenant count. */
  async chatsOf(userIds: readonly string[], tenantId: string | null): Promise<Array<{ userId: string; chatId: number; locale: string | null }>> {
    if (userIds.length === 0) return [];
    const ids = inArray(botUsers.userId, [...userIds]);
    const rows = await this.db()
      .select({ userId: botUsers.userId, chatId: botUsers.chatId, locale: botUsers.locale })
      .from(botUsers)
      .where(tenantId === null ? ids : and(ids, eq(botUsers.tenantId, tenantId)))
      .orderBy(asc(botUsers.createdAt), asc(botUsers.id));
    return rows.filter((r): r is { userId: string; chatId: number; locale: string | null } => r.userId !== null);
  }
}

/**
 * The notify resolver of `telegram`: for each linked app user, the chat ids of the bot users table
 * as `telegram` addresses, and the locale of the oldest row. An id with no linked row is left out,
 * so another resolver can give it. `notify` binds it into `RECIPIENTS` when telegram is installed.
 */
export function telegramRecipients(users: () => BotUserStore): TelegramRecipientResolver {
  return {
    async resolve(userIds, ctx) {
      if (!ctx.channels.includes('telegram')) return [];
      const rows = await users().chatsOf([...new Set(userIds)], ctx.tenantId);
      const byUser = new Map<string, { userId: string; locale?: string; chats: string[] }>();
      for (const r of rows) {
        const profile = byUser.get(r.userId) ?? { userId: r.userId, chats: [] };
        if (profile.locale === undefined && r.locale !== null) profile.locale = r.locale;
        if (!profile.chats.includes(String(r.chatId))) profile.chats.push(String(r.chatId));
        byUser.set(r.userId, profile);
      }
      return [...byUser.values()].map((p) => ({ userId: p.userId, ...(p.locale ? { locale: p.locale } : {}), addresses: { telegram: p.chats } }));
    },
  };
}

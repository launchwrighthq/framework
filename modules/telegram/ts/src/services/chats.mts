// The chats that a bot is in and the reach facts of private chats. A `my_chat_member` update of a group or a
// channel writes `telegram_chats`; of a private chat it sets or clears `blockedAt` of the bot user. A
// `write_access_allowed` message records that the bot may write. A chat can be bound to a subject.
import { type Db, DEFAULT_TENANT_ID, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, eq, type SQL } from 'drizzle-orm';
import type { BotRef, TgContext } from '../engine/services/context.mts';
import { defineFeature, type FeatureDef } from '../engine/services/feature.mts';
import type { TgChatMemberUpdated } from '../engine/services/types.mts';
import { type ChatRow, chats } from '../schema.mts';
import type { BotUserStore } from './users.mts';

/** What a chat is bound to: a tenant, an org or a user of the app. */
export interface ChatSubject {
  type: 'tenant' | 'org' | 'user';
  id: string;
}

/** The statuses in which the bot is in the chat. */
const PRESENT = new Set(['member', 'administrator', 'creator', 'restricted']);

export class ChatStore {
  constructor(
    private readonly db: () => Db,
    private readonly clock: Pick<Clock, 'date'>,
  ) {}

  /** Writes the bot's membership of a group or a channel from a `my_chat_member` update. */
  async record(bot: BotRef, update: TgChatMemberUpdated, opts: WriteOptions = {}): Promise<ChatRow | undefined> {
    if (opts.tx) return withTx(this, opts.tx).record(bot, update);
    const chat = update.chat;
    if (chat.type === 'private') return undefined;
    const status = String(update.new_chat_member?.status ?? 'left');
    const values = { tenantId: bot.tenantId ?? DEFAULT_TENANT_ID, botId: bot.id, chatId: chat.id, type: chat.type, title: chat.title ?? null, status };
    const [row] = await this.db()
      .insert(chats)
      .values(values)
      .onConflictDoUpdate({ target: [chats.botId, chats.chatId], set: { type: values.type, title: values.title, status } })
      .returning();
    return row;
  }

  /** Binds a chat of a bot to a subject. The bot must be in the chat. */
  async bind(botId: number, chatId: number, subject: ChatSubject, opts: WriteOptions = {}): Promise<ChatRow> {
    if (opts.tx) return withTx(this, opts.tx).bind(botId, chatId, subject);
    const [row] = await this.db()
      .update(chats)
      .set({ subjectType: subject.type, subjectId: subject.id, boundAt: this.clock.date() })
      .where(and(eq(chats.botId, botId), eq(chats.chatId, chatId)))
      .returning();
    if (!row) throw new LaunchwrightError('telegram.chats.unknown', `Bot ${botId} is not in chat ${chatId}.`, { context: { botId, chatId } });
    if (!PRESENT.has(row.status)) throw new LaunchwrightError('telegram.chats.left', `Bot ${botId} left chat ${chatId}.`, { context: { botId, chatId, status: row.status } });
    return row;
  }

  /** Drops the binding of a chat. False when it had none. */
  async unbind(botId: number, chatId: number, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).unbind(botId, chatId);
    const rows = await this.db()
      .update(chats)
      .set({ subjectType: null, subjectId: null, boundAt: null })
      .where(and(eq(chats.botId, botId), eq(chats.chatId, chatId)))
      .returning({ subjectId: chats.subjectId });
    return rows.length > 0;
  }

  /** The chats bound to a subject in a tenant where the bot still is, oldest first. */
  async boundTo(tenantId: string, subject: ChatSubject): Promise<ChatRow[]> {
    const rows = await this.db()
      .select()
      .from(chats)
      .where(and(eq(chats.tenantId, tenantId), eq(chats.subjectType, subject.type), eq(chats.subjectId, subject.id)))
      .orderBy(asc(chats.createdAt));
    return rows.filter((r) => PRESENT.has(r.status));
  }

  /** The chats of a tenant, optionally of one bot, by title. */
  async list(tenantId: string, botId?: number): Promise<ChatRow[]> {
    const where: SQL[] = [eq(chats.tenantId, tenantId)];
    if (botId !== undefined) where.push(eq(chats.botId, botId));
    return this.db().select().from(chats).where(and(...where)).orderBy(asc(chats.title));
  }
}

export interface MembersFeatureOptions {
  /** Writes groups and channels to `telegram_chats`. */
  chats?: () => ChatStore;
  /** Writes blocked and write access facts of private chats to `telegram_users`. */
  users?: () => BotUserStore;
  clock: Pick<Clock, 'date'>;
}

/** The feature that tracks `my_chat_member` and `write_access_allowed` for every bot. */
export function membersFeature(opts: MembersFeatureOptions): FeatureDef {
  return defineFeature({
    name: 'telegram-members',
    updates: {
      async my_chat_member(ctx: TgContext) {
        const update = ctx.update.my_chat_member;
        if (!update) return;
        if (update.chat.type !== 'private') {
          await opts.chats?.().record(ctx.bot, update);
          return;
        }
        const users = opts.users?.();
        if (!users) return;
        const status = String(update.new_chat_member?.status ?? '');
        // `kicked` is a block; `member` is a start after a block.
        if (status === 'kicked') await users.setBlocked(ctx.bot.id, update.from.id, opts.clock.date());
        else if (status === 'member') await users.allowWrite(ctx.bot.id, update.from.id, 'member', opts.clock.date());
      },
    },
    middlewares: [
      async (ctx, next) => {
        const allowed = (ctx.update.message as Record<string, unknown> | undefined)?.write_access_allowed;
        if (allowed && ctx.from && opts.users) await opts.users().allowWrite(ctx.bot.id, ctx.from.id, 'write_access_allowed', opts.clock.date());
        await next();
      },
    ],
  });
}

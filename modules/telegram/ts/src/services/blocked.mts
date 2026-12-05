// The blocked set: the chats that answered a send with 403 `blocked`. The sender adds to it. A chat
// leaves it when the user starts the bot again (`remove`).
import type { Db } from '@launchwrighthq/db';
import type { EventBus } from '@launchwrighthq/kernel';
import { and, eq, inArray } from 'drizzle-orm';
import { chatBlocked, chatUnblocked } from '../events.mts';
import { blocked } from '../schema.mts';

export interface BlockedSet {
  add(botId: number, chatId: number, reason?: string): Promise<void>;
  remove(botId: number, chatId: number): Promise<void>;
  /** The members of `chatIds`. */
  members(botId: number, chatIds: readonly number[]): Promise<Set<number>>;
}

export class DbBlockedSet implements BlockedSet {
  constructor(
    private readonly db: () => Db,
    /** The bus that gets the events of `events.mts` after each change. */
    private readonly events: () => Pick<EventBus, 'emit'> | undefined = () => undefined,
  ) {}

  async add(botId: number, chatId: number, reason = 'blocked'): Promise<void> {
    const added = await this.db().insert(blocked).values({ botId, chatId, reason }).onConflictDoNothing().returning({ chatId: blocked.chatId });
    if (added.length > 0) await this.events()?.emit(chatBlocked, { botId, chatId, reason });
  }

  async remove(botId: number, chatId: number): Promise<void> {
    const gone = await this.db()
      .delete(blocked)
      .where(and(eq(blocked.botId, botId), eq(blocked.chatId, chatId)))
      .returning({ chatId: blocked.chatId });
    if (gone.length > 0) await this.events()?.emit(chatUnblocked, { botId, chatId });
  }

  async members(botId: number, chatIds: readonly number[]): Promise<Set<number>> {
    if (chatIds.length === 0) return new Set();
    const rows = await this.db()
      .select({ chatId: blocked.chatId })
      .from(blocked)
      .where(and(eq(blocked.botId, botId), inArray(blocked.chatId, [...chatIds])));
    return new Set(rows.map((r) => r.chatId));
  }
}

export class MemoryBlockedSet implements BlockedSet {
  private readonly set = new Set<string>();

  async add(botId: number, chatId: number): Promise<void> {
    this.set.add(`${botId}:${chatId}`);
  }

  async remove(botId: number, chatId: number): Promise<void> {
    this.set.delete(`${botId}:${chatId}`);
  }

  async members(botId: number, chatIds: readonly number[]): Promise<Set<number>> {
    return new Set(chatIds.filter((id) => this.set.has(`${botId}:${id}`)));
  }
}

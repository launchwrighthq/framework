// The blocked set: the chats that answered a send with 403 `blocked`. The sender adds to it. A chat
// leaves it when the user starts the bot again (`remove`).
import type { Db } from '@launchwrighthq/db';
import { and, eq, inArray } from 'drizzle-orm';
import { blocked } from '../schema.mts';

export interface BlockedSet {
  add(botId: number, chatId: number, reason?: string): Promise<void>;
  remove(botId: number, chatId: number): Promise<void>;
  /** The members of `chatIds`. */
  members(botId: number, chatIds: readonly number[]): Promise<Set<number>>;
}

export class DbBlockedSet implements BlockedSet {
  constructor(private readonly db: () => Db) {}

  async add(botId: number, chatId: number, reason = 'blocked'): Promise<void> {
    await this.db().insert(blocked).values({ botId, chatId, reason }).onConflictDoNothing();
  }

  async remove(botId: number, chatId: number): Promise<void> {
    await this.db()
      .delete(blocked)
      .where(and(eq(blocked.botId, botId), eq(blocked.chatId, chatId)));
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

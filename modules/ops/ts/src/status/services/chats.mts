// The chats and the mutes of the status app, in tables `ops_status_chat` and `ops_status_mute`.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, gt, ne } from 'drizzle-orm';
import { SEVERITIES, type Severity } from '../../drivers/alerts/contract.mts';
import { type ChatState, statusChats, statusMutes } from '../schema.mts';
import type { StatusEvent } from './event.mts';

export interface StatusChat {
  chatId: string;
  title: string | null;
  state: ChatState;
  /** The lowest severity that the chat gets. */
  level: Severity;
  sources: 'all' | string[];
  /** Quiet hours, whole hours 0 to 23 in `opsStatus.timezone`: from `quietFrom` up to `quietTo`. */
  quietFrom: number | null;
  quietTo: number | null;
  home: boolean;
}

export type ChatPatch = Partial<Pick<StatusChat, 'title' | 'state' | 'level' | 'sources' | 'quietFrom' | 'quietTo'>>;

type ChatRow = typeof statusChats.$inferSelect;

const toChat = (r: ChatRow): StatusChat => ({
  chatId: r.chatId,
  title: r.title,
  state: r.state,
  level: r.level as Severity,
  sources: r.sources,
  quietFrom: r.quietFrom,
  quietTo: r.quietTo,
  home: r.home,
});

/** The chats that the bot is in. Each write method takes `{ tx }`. */
export class StatusChatStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock = systemClock,
  ) {}

  async list(): Promise<StatusChat[]> {
    return (await this.db.select().from(statusChats).orderBy(asc(statusChats.chatId))).map(toChat);
  }

  async get(chatId: string): Promise<StatusChat | undefined> {
    const [row] = await this.db.select().from(statusChats).where(eq(statusChats.chatId, chatId)).limit(1);
    return row ? toChat(row) : undefined;
  }

  /**
   * The bot joined a chat. A new chat gets a row in the `off` state, and a `removed` row comes
   * back as `off`. `joined` is false when the chat was `on` or `off` already.
   */
  async join(chatId: string, title: string | null, opts: WriteOptions = {}): Promise<{ chat: StatusChat; joined: boolean }> {
    if (!opts.tx) return this.db.transaction((tx) => this.join(chatId, title, { tx }));
    const tx = opts.tx;
    const [inserted] = await tx.insert(statusChats).values({ chatId, title, state: 'off' }).onConflictDoNothing({ target: statusChats.chatId }).returning();
    if (inserted) return { chat: toChat(inserted), joined: true };
    const [row] = await tx.select().from(statusChats).where(eq(statusChats.chatId, chatId)).for('update');
    const revive = row?.state === 'removed';
    const [updated] = await tx
      .update(statusChats)
      .set({ title, ...(revive ? { state: 'off' as const } : {}), updatedAt: this.clock.date() })
      .where(eq(statusChats.chatId, chatId))
      .returning();
    return { chat: toChat(updated as ChatRow), joined: revive };
  }

  /** The bot left a chat or was removed: the row turns `removed`. False when the chat has no row. */
  async remove(chatId: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).remove(chatId);
    const rows = await this.db.update(statusChats).set({ state: 'removed', updatedAt: this.clock.date() }).where(eq(statusChats.chatId, chatId)).returning();
    return rows.length > 0;
  }

  /** Changes the fields of `patch`. Undefined when the chat has no row. */
  async update(chatId: string, patch: ChatPatch, opts: WriteOptions = {}): Promise<StatusChat | undefined> {
    if (opts.tx) return withTx(this, opts.tx).update(chatId, patch);
    const [row] = await this.db
      .update(statusChats)
      .set({ ...patch, updatedAt: this.clock.date() })
      .where(eq(statusChats.chatId, chatId))
      .returning();
    return row ? toChat(row) : undefined;
  }

  /**
   * Makes `chatId` the one home chat. A new row is `on` at level `info` with every source. An
   * existing row keeps its state, level and sources, so an owner's change stays.
   */
  async ensureHome(chatId: string, opts: WriteOptions = {}): Promise<StatusChat> {
    if (!opts.tx) return this.db.transaction((tx) => this.ensureHome(chatId, { tx }));
    const tx = opts.tx;
    const at = this.clock.date();
    await tx.update(statusChats).set({ home: false, updatedAt: at }).where(and(eq(statusChats.home, true), ne(statusChats.chatId, chatId)));
    const [row] = await tx
      .insert(statusChats)
      .values({ chatId, state: 'on', level: 'info', sources: 'all', home: true })
      .onConflictDoUpdate({ target: statusChats.chatId, set: { home: true, updatedAt: at } })
      .returning();
    return toChat(row as ChatRow);
  }
}

export interface StatusMute {
  /** A key glob: `*` matches any text. */
  pattern: string;
  until: Date;
  /** The Telegram user id of the owner who set it. */
  setBy: number;
}

/** The mutes. A mute of a pattern holds back every event whose key matches it, in every chat. */
export class StatusMuteStore {
  constructor(private readonly db: Db) {}

  /** Adds a mute, or moves the end of the mute of the same pattern. */
  async add(pattern: string, until: Date, setBy: number, opts: WriteOptions = {}): Promise<StatusMute> {
    if (opts.tx) return withTx(this, opts.tx).add(pattern, until, setBy);
    await this.db.insert(statusMutes).values({ pattern, until, setBy }).onConflictDoUpdate({ target: statusMutes.pattern, set: { until, setBy } });
    return { pattern, until, setBy };
  }

  /** Ends the mute of `pattern`. False when there was none. */
  async remove(pattern: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).remove(pattern);
    return (await this.db.delete(statusMutes).where(eq(statusMutes.pattern, pattern)).returning()).length > 0;
  }

  /** The mutes that have not ended at `now`, the first to end first. */
  async active(now: Date): Promise<StatusMute[]> {
    const rows = await this.db.select().from(statusMutes).where(gt(statusMutes.until, now)).orderBy(asc(statusMutes.until), asc(statusMutes.pattern));
    return rows.map((r) => ({ pattern: r.pattern, until: r.until, setBy: r.setBy }));
  }
}

/** The order of a severity: `info` 0, `warning` 1, `critical` 2. */
export const severityRank = (s: Severity): number => SEVERITIES.indexOf(s);

/** True when `chat` is on, its level is reached and its sources hold the source of `event`. */
export function chatTakes(chat: StatusChat, event: Pick<StatusEvent, 'severity' | 'source'>): boolean {
  if (chat.state !== 'on' || severityRank(event.severity) < severityRank(chat.level)) return false;
  return chat.sources === 'all' || chat.sources.includes(event.source);
}

/** The hour 0 to 23 of `at` in the IANA zone `timezone`. */
export function hourIn(at: Date, timezone: string): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(at));
}

/** True inside the quiet hours of `chat`. A range may pass midnight, for example 22 to 7. Equal ends mean no quiet hours. */
export function inQuietHours(chat: Pick<StatusChat, 'quietFrom' | 'quietTo'>, at: Date, timezone: string): boolean {
  const { quietFrom: from, quietTo: to } = chat;
  if (from === null || to === null || from === to) return false;
  const h = hourIn(at, timezone);
  return from < to ? h >= from && h < to : h >= from || h < to;
}

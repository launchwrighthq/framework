// The in-app feed that the `in-app` channel writes.
import { type Db, paged, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, or } from 'drizzle-orm';
import { inbox } from '../schema.mts';

export type InboxItem = typeof inbox.$inferSelect;

/** The last item that a reader saw: its `createdAt` and its id. */
export interface InboxCursor {
  createdAt: Date;
  id: string;
}

/** The rows of `notify_inbox` of one user. Every method filters on the user id. */
export class Inbox {
  constructor(
    private readonly db: () => Db,
    private readonly clock: () => Clock = () => systemClock,
  ) {}

  /** The newest items first. `before` is the `createdAt` of the last item of the previous page. */
  async list(userId: string, opts: { unread?: boolean; limit?: number; before?: Date } = {}): Promise<InboxItem[]> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const where = and(eq(inbox.userId, userId), opts.unread ? isNull(inbox.readAt) : undefined, opts.before ? lt(inbox.createdAt, opts.before) : undefined);
    return this.db().select().from(inbox).where(where).orderBy(desc(inbox.createdAt), desc(inbox.id)).limit(limit);
  }

  /**
   * The items after `cursor`, oldest first: a later `createdAt`, or the same time and a greater id.
   * The inbox stream reads with it, so each poll reads only the rows that it has not sent.
   */
  async after(userId: string, cursor: InboxCursor, limit = 50): Promise<InboxItem[]> {
    const newer = or(gt(inbox.createdAt, cursor.createdAt), and(eq(inbox.createdAt, cursor.createdAt), gt(inbox.id, cursor.id)));
    return this.db()
      .select()
      .from(inbox)
      .where(and(eq(inbox.userId, userId), newer))
      .orderBy(asc(inbox.createdAt), asc(inbox.id))
      .limit(Math.min(Math.max(limit, 1), 200));
  }

  /**
   * One page of the items of the user, newest first, and the count of every matching item.
   * `tenantId` keeps the items of one tenant. `pageSize` is 1 to 200, default 25: another value throws `db.page.invalid`.
   */
  async page(userId: string, opts: { tenantId?: string; unread?: boolean; page?: number; pageSize?: number } = {}): Promise<{ rows: InboxItem[]; total: number }> {
    const where = and(eq(inbox.userId, userId), opts.tenantId ? eq(inbox.tenantId, opts.tenantId) : undefined, opts.unread ? isNull(inbox.readAt) : undefined);
    const rows = await paged(this.db().select().from(inbox).where(where).orderBy(desc(inbox.createdAt), desc(inbox.id)), opts);
    const [n] = await this.db().select({ n: count() }).from(inbox).where(where);
    return { rows, total: Number(n?.n ?? 0) };
  }

  /** One item of the user, or undefined. `tenantId` keeps an item of that tenant only. */
  async get(userId: string, id: string, tenantId?: string): Promise<InboxItem | undefined> {
    const [row] = await this.db()
      .select()
      .from(inbox)
      .where(and(eq(inbox.userId, userId), eq(inbox.id, id), tenantId ? eq(inbox.tenantId, tenantId) : undefined));
    return row;
  }

  async unreadCount(userId: string): Promise<number> {
    const [row] = await this.db()
      .select({ n: count() })
      .from(inbox)
      .where(and(eq(inbox.userId, userId), isNull(inbox.readAt)));
    return Number(row?.n ?? 0);
  }

  /** Marks items read: the listed ids, or every unread item. Returns the count. `at` defaults to the clock time. */
  async markRead(userId: string, ids?: string[], at: Date = this.clock().date(), opts: WriteOptions = {}): Promise<number> {
    if (opts.tx) return withTx(this, opts.tx).markRead(userId, ids, at);
    if (ids !== undefined && ids.length === 0) return 0;
    const rows = await this.db()
      .update(inbox)
      .set({ readAt: at })
      .where(and(eq(inbox.userId, userId), isNull(inbox.readAt), ids ? inArray(inbox.id, ids) : undefined))
      .returning({ id: inbox.id });
    return rows.length;
  }

  /** Deletes one item of the user. Returns true when it existed. */
  async remove(userId: string, id: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).remove(userId, id);
    const rows = await this.db()
      .delete(inbox)
      .where(and(eq(inbox.userId, userId), eq(inbox.id, id)))
      .returning({ id: inbox.id });
    return rows.length > 0;
  }
}

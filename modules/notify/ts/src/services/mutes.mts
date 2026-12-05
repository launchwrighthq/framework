// The mutes of a user: a whole type, or one subject of a type, until a time or for good.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { mutes } from '../schema.mts';
import type { NotificationCatalog } from './catalog.mts';

export type Mute = typeof mutes.$inferSelect;

/** The rows of `notify_mutes`. Every method filters on the user id. */
export class Mutes {
  constructor(
    private readonly db: () => Db,
    private readonly catalog: NotificationCatalog,
  ) {}

  /**
   * Mutes `type`, or one `subject` of it, until `until` or for good. A second mute of one type and
   * subject replaces the time. Throws `notify.type.unknown`.
   */
  async add(userId: string, type: string, opts: { subject?: string; until?: Date | null } = {}): Promise<Mute> {
    this.catalog.get(type);
    const subject = opts.subject ?? '';
    if (subject.length > 200) throw new LaunchwrightError('notify.mute.subject', 'A mute subject has at most 200 characters.', { context: { type } });
    const [row] = await this.db()
      .insert(mutes)
      .values({ userId, type, subject, until: opts.until ?? null })
      .onConflictDoUpdate({ target: [mutes.userId, mutes.type, mutes.subject], set: { until: opts.until ?? null } })
      .returning();
    return row as Mute;
  }

  /** Removes one mute of the user. Returns true when it existed. */
  async remove(userId: string, id: string): Promise<boolean> {
    const gone = await this.db()
      .delete(mutes)
      .where(and(eq(mutes.userId, userId), eq(mutes.id, id)))
      .returning({ id: mutes.id });
    return gone.length > 0;
  }

  /** The live mutes of the user, oldest first. */
  async list(userId: string, now: Date): Promise<Mute[]> {
    return this.db()
      .select()
      .from(mutes)
      .where(and(eq(mutes.userId, userId), or(isNull(mutes.until), gt(mutes.until, now))))
      .orderBy(asc(mutes.createdAt), asc(mutes.id));
  }

  /** The live muted subjects of `type` per user. `''` in the set mutes the whole type. */
  async active(db: Db, userIds: string[], type: string, now: Date): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    if (userIds.length === 0) return out;
    const rows = await db
      .select({ userId: mutes.userId, subject: mutes.subject })
      .from(mutes)
      .where(and(inArray(mutes.userId, userIds), eq(mutes.type, type), or(isNull(mutes.until), gt(mutes.until, now))));
    for (const r of rows) out.set(r.userId, (out.get(r.userId) ?? new Set()).add(r.subject));
    return out;
  }
}

// The mutes of a user: a whole type, or one subject of a type, until a time or for good.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { muteRemoved, muteSaved, type MutePayload } from '../events.mts';
import { mutes } from '../schema.mts';
import type { NotificationCatalog } from './catalog.mts';

export type Mute = typeof mutes.$inferSelect;

function payloadOf(row: Mute): MutePayload {
  return { muteId: row.id, userId: row.userId, type: row.type, subject: row.subject, until: row.until?.toISOString() ?? null };
}

/** The rows of `notify_mutes`. Every method filters on the user id. */
export class Mutes {
  constructor(
    private readonly db: () => Db,
    private readonly catalog: NotificationCatalog,
    /** The bus that gets the events of `events.mts` after each change. */
    private readonly events: () => Pick<EventBus, 'emit'> | undefined = () => undefined,
  ) {}

  /**
   * Mutes `type`, or one `subject` of it, until `until` or for good. A second mute of one type and
   * subject replaces the time. Throws `notify.type.unknown`.
   */
  async add(userId: string, type: string, opts: { subject?: string; until?: Date | null } & WriteOptions = {}): Promise<Mute> {
    if (opts.tx) return withTx(this, opts.tx).add(userId, type, { ...opts, tx: undefined });
    this.catalog.get(type);
    const subject = opts.subject ?? '';
    if (subject.length > 200) throw new LaunchwrightError('notify.mute.subject', 'A mute subject has at most 200 characters.', { context: { type } });
    const [row] = await this.db()
      .insert(mutes)
      .values({ userId, type, subject, until: opts.until ?? null })
      .onConflictDoUpdate({ target: [mutes.userId, mutes.type, mutes.subject], set: { until: opts.until ?? null } })
      .returning();
    await this.events()?.emit(muteSaved, payloadOf(row as Mute), { tx: this.db() });
    return row as Mute;
  }

  /** Removes one mute of the user. Returns true when it existed. */
  async remove(userId: string, id: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).remove(userId, id);
    const gone = await this.db()
      .delete(mutes)
      .where(and(eq(mutes.userId, userId), eq(mutes.id, id)))
      .returning();
    if (gone[0]) await this.events()?.emit(muteRemoved, payloadOf(gone[0]), { tx: this.db() });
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

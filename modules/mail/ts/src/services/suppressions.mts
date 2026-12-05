// The suppression list of `mail`. Every send checks it. A bounce, a complaint or an operator
// blocks every message to an address. An unsubscribe blocks only bulk mail, that is a message with
// an `unsubscribe` link.
import { type Db, paged } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { mailSuppressions, type SuppressionReason } from '../schema.mts';
import type { NormalizedEvent } from './inbound.mts';

export type Suppression = typeof mailSuppressions.$inferSelect;

const REASONS: readonly SuppressionReason[] = ['bounce', 'complaint', 'unsubscribe', 'manual'];

/** The reasons that block every message. `unsubscribe` blocks only bulk mail. */
const BLOCKS_ALL = new Set<string>(['bounce', 'complaint', 'manual']);

/** The rows of `mail_suppressions`. Addresses are kept and compared in lower case. */
export class MailSuppressions {
  constructor(private readonly db: () => Db) {}

  /**
   * Adds an address. A second add keeps one row. A reason that blocks every message replaces the
   * reason `unsubscribe`, never the other way. Throws `mail.suppression.reason`.
   */
  async add(address: string, reason: SuppressionReason, opts: { source?: string; tx?: Db } = {}): Promise<void> {
    if (!REASONS.includes(reason)) {
      throw new LaunchwrightError('mail.suppression.reason', `"${String(reason)}" is not bounce, complaint, unsubscribe or manual.`, { context: { reason } });
    }
    await (opts.tx ?? this.db())
      .insert(mailSuppressions)
      .values({ address: address.trim().toLowerCase(), reason, source: opts.source ?? null })
      .onConflictDoUpdate({
        target: mailSuppressions.address,
        set: { reason: sql`case when ${mailSuppressions.reason} = 'unsubscribe' then excluded.reason else ${mailSuppressions.reason} end` },
      });
  }

  /** Removes an address. Returns true when a row went. */
  async remove(address: string): Promise<boolean> {
    const gone = await this.db()
      .delete(mailSuppressions)
      .where(eq(mailSuppressions.address, address.trim().toLowerCase()))
      .returning({ id: mailSuppressions.id });
    return gone.length > 0;
  }

  /** The row of an address, or undefined. */
  async get(address: string): Promise<Suppression | undefined> {
    const [row] = await this.db().select().from(mailSuppressions).where(eq(mailSuppressions.address, address.trim().toLowerCase()));
    return row;
  }

  /**
   * The addresses of the list that a message may not reach, in lower case. `bulk` is true for a
   * message with an `unsubscribe` link.
   */
  async blocked(addresses: string[], bulk: boolean): Promise<Set<string>> {
    const wanted = [...new Set(addresses.map((a) => a.trim().toLowerCase()))];
    if (wanted.length === 0) return new Set();
    const rows = await this.db()
      .select({ address: mailSuppressions.address, reason: mailSuppressions.reason })
      .from(mailSuppressions)
      .where(inArray(mailSuppressions.address, wanted));
    return new Set(rows.filter((r) => bulk || BLOCKS_ALL.has(r.reason)).map((r) => r.address));
  }

  /** One page of the list, newest first. `pageSize` is 1 to 200, default 50: another value throws `db.page.invalid`. */
  async list(opts: { reason?: SuppressionReason; page?: number; pageSize?: number } = {}): Promise<{ rows: Suppression[]; total: number }> {
    const where = opts.reason ? eq(mailSuppressions.reason, opts.reason) : undefined;
    const rows = await paged(this.db().select().from(mailSuppressions).where(and(where)).orderBy(desc(mailSuppressions.createdAt), desc(mailSuppressions.id)), opts, { size: 50 });
    const [n] = await this.db().select({ n: count() }).from(mailSuppressions).where(and(where));
    return { rows, total: Number(n?.n ?? 0) };
  }

  /**
   * Adds the recipient of each `bounced` and `complained` event of `inbound.verify`. An event
   * without a recipient adds nothing. Returns the count of events that added or kept a row.
   */
  async fromEvents(events: NormalizedEvent[]): Promise<number> {
    let added = 0;
    for (const e of events) {
      if (e.recipient === undefined || (e.type !== 'bounced' && e.type !== 'complained')) continue;
      await this.add(e.recipient, e.type === 'bounced' ? 'bounce' : 'complaint', { source: `${e.driver}:${e.eventId ?? e.messageId}` });
      added += 1;
    }
    return added;
  }
}

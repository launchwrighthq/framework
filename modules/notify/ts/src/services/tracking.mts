// The opens and the conversions of sent deliveries, and the rates per type for the console.
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import { deliveries } from '../schema.mts';
import { DIGEST_TYPE, type NotificationCatalog } from './catalog.mts';

/** The open and conversion counts of one type, for the console. */
export interface TypeRates {
  type: string;
  sent: number;
  opened: number;
  /** Sent rows of a type that names a conversion. */
  convertible: number;
  converted: number;
  /** `opened / sent`, or null with nothing sent. */
  openRate: number | null;
  /** `converted / convertible`, or null when the type names no conversion. */
  conversionRate: number | null;
}

/** The counts of every type in one period, for the console strip. */
export interface PeriodFigures {
  sent: number;
  opened: number;
  converted: number;
  failed: number;
}

const HOUR = 3_600_000;

/** The rows created in `[from, to)` of one tenant or all, without the digest rows. */
function inPeriod(opts: { tenantId?: string; from: Date; to: Date }) {
  return and(
    opts.tenantId !== undefined ? eq(deliveries.tenantId, opts.tenantId) : undefined,
    gte(deliveries.createdAt, opts.from),
    lt(deliveries.createdAt, opts.to),
    ne(deliveries.type, DIGEST_TYPE),
  );
}

export class DeliveryTracking {
  constructor(
    private readonly db: () => Db,
    private readonly catalog: NotificationCatalog,
  ) {}

  /** Records the open of the delivery with `mark`, once. Gives false for an unknown mark or a second open. */
  async opened(mark: string, at: Date, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).opened(mark, at);
    const rows = await this.db()
      .update(deliveries)
      .set({ openedAt: at })
      .where(and(eq(deliveries.openMark, mark), isNull(deliveries.openedAt)))
      .returning({ id: deliveries.id });
    return rows.length > 0;
  }

  /** Marks the in-app deliveries of read inbox items opened. The inbox row id is the delivery id. */
  async openedInbox(userId: string, ids: string[], at: Date, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).openedInbox(userId, ids, at);
    if (ids.length === 0) return;
    await this.db()
      .update(deliveries)
      .set({ openedAt: at })
      .where(and(eq(deliveries.userId, userId), inArray(deliveries.id, ids), isNull(deliveries.openedAt)));
  }

  /**
   * Records a conversion `event` of a user: the newest sent delivery whose type names this event,
   * sent within the type's `withinHours`, and not yet converted, gets `converted_at`. Gives true
   * when a delivery took it. With `subject`, only a delivery about that id can take it.
   */
  async convert(userId: string, event: string, at: Date, opts: WriteOptions & { subject?: string } = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx).convert(userId, event, at, { ...opts, tx: undefined });
    const hours = Math.max(0, ...this.catalog.all().filter((d) => d.conversion?.event === event).map((d) => d.conversion?.withinHours ?? 24));
    if (hours === 0) return false;
    const candidates = await this.db()
      .select({ id: deliveries.id, type: deliveries.type, sentAt: deliveries.sentAt })
      .from(deliveries)
      .where(
        and(
          eq(deliveries.userId, userId),
          eq(deliveries.conversion, event),
          opts.subject === undefined ? undefined : eq(deliveries.conversionSubject, opts.subject),
          eq(deliveries.state, 'sent'),
          isNull(deliveries.convertedAt),
          gte(deliveries.sentAt, new Date(at.getTime() - hours * HOUR)),
          lte(deliveries.sentAt, at),
        ),
      )
      .orderBy(desc(deliveries.sentAt), desc(deliveries.id));
    const hit = candidates.find((c) => {
      const def = this.catalog.has(c.type) ? this.catalog.get(c.type) : undefined;
      const within = (def?.conversion?.withinHours ?? 24) * HOUR;
      return c.sentAt !== null && at.getTime() - c.sentAt.getTime() <= within;
    });
    if (hit === undefined) return false;
    const rows = await this.db()
      .update(deliveries)
      .set({ convertedAt: at })
      .where(and(eq(deliveries.id, hit.id), isNull(deliveries.convertedAt)))
      .returning({ id: deliveries.id });
    return rows.length > 0;
  }

  /** Sent, opened, converted and failed counts over every type, of rows created in `[from, to)`, in one tenant or all. */
  async figures(opts: { tenantId?: string; from: Date; to: Date }): Promise<PeriodFigures> {
    const [row] = await this.db()
      .select({
        sent: sql<number>`count(*) filter (where ${deliveries.state} = 'sent')::int`,
        opened: sql<number>`count(*) filter (where ${deliveries.state} = 'sent' and ${deliveries.openedAt} is not null)::int`,
        converted: sql<number>`count(*) filter (where ${deliveries.state} = 'sent' and ${deliveries.convertedAt} is not null)::int`,
        failed: sql<number>`count(*) filter (where ${deliveries.state} = 'failed')::int`,
      })
      .from(deliveries)
      .where(inPeriod(opts));
    return { sent: Number(row?.sent ?? 0), opened: Number(row?.opened ?? 0), converted: Number(row?.converted ?? 0), failed: Number(row?.failed ?? 0) };
  }

  /** Sent, opened and converted counts per type, of rows created in `[from, to)`, in one tenant or all. */
  async rates(opts: { tenantId?: string; from: Date; to: Date }): Promise<TypeRates[]> {
    const rows = await this.db()
      .select({
        type: deliveries.type,
        sent: sql<number>`count(*) filter (where ${deliveries.state} = 'sent')::int`,
        opened: sql<number>`count(*) filter (where ${deliveries.state} = 'sent' and ${deliveries.openedAt} is not null)::int`,
        convertible: sql<number>`count(*) filter (where ${deliveries.state} = 'sent' and ${deliveries.conversion} is not null)::int`,
        converted: sql<number>`count(*) filter (where ${deliveries.state} = 'sent' and ${deliveries.convertedAt} is not null)::int`,
      })
      .from(deliveries)
      .where(inPeriod(opts))
      .groupBy(deliveries.type)
      .orderBy(asc(deliveries.type));
    return rows.map((r) => {
      const sent = Number(r.sent);
      const convertible = Number(r.convertible);
      return {
        type: r.type,
        sent,
        opened: Number(r.opened),
        convertible,
        converted: Number(r.converted),
        openRate: sent === 0 ? null : Number(r.opened) / sent,
        conversionRate: convertible === 0 ? null : Number(r.converted) / convertible,
      };
    });
  }
}

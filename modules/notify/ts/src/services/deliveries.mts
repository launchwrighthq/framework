// Reads of the delivery log (`notify_deliveries`) for a console view.
import { type Db, paged } from '@launchwrighthq/db';
import { and, count, desc, eq, isNull, type SQL } from 'drizzle-orm';
import { deliveries, type DeliveryState } from '../schema.mts';

export type DeliveryRow = typeof deliveries.$inferSelect;

/** The tenant condition of a delivery row that was read before. A system notification has no tenant. */
export function inTenantOf(row: Pick<DeliveryRow, 'tenantId'>): SQL {
  return row.tenantId === null ? isNull(deliveries.tenantId) : eq(deliveries.tenantId, row.tenantId);
}

/** The filters and the page of `Deliveries.list`. */
export interface DeliveryQuery {
  /** The tenant of the rows. Every list is of one tenant. */
  tenantId: string;
  state?: DeliveryState;
  type?: string;
  channel?: string;
  userId?: string;
  /** 1 or more. Default 1. */
  page?: number;
  /** 1 to 200. Default 25. */
  pageSize?: number;
}

/** The delivery rows of one tenant. The send path writes them; this class only reads them. */
export class Deliveries {
  constructor(private readonly db: () => Db) {}

  /** One page of the rows of `q.tenantId`, newest first, and the count of every matching row. */
  async list(q: DeliveryQuery): Promise<{ rows: DeliveryRow[]; total: number }> {
    const where = and(
      eq(deliveries.tenantId, q.tenantId),
      q.state ? eq(deliveries.state, q.state) : undefined,
      q.type ? eq(deliveries.type, q.type) : undefined,
      q.channel ? eq(deliveries.channel, q.channel) : undefined,
      q.userId ? eq(deliveries.userId, q.userId) : undefined,
    );
    const rows = await paged(this.db().select().from(deliveries).where(where).orderBy(desc(deliveries.createdAt), desc(deliveries.id)), q);
    const [n] = await this.db().select({ n: count() }).from(deliveries).where(where);
    return { rows, total: Number(n?.n ?? 0) };
  }
}

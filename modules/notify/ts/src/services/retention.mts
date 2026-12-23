// The retention of notify: old ended deliveries, old read inbox rows and their digest items.
import type { Db } from '@launchwrighthq/db';
import { and, inArray, isNotNull, lt } from 'drizzle-orm';
import type { NotifyConfig } from '../config.mts';
import { deliveries, digestItems, inbox } from '../schema.mts';

const DAY = 86_400_000;

/**
 * Deletes the delivery rows that ended (sent, failed or skipped) and are older than `retention.deliveryDays`, the
 * read inbox rows older than `retention.inboxReadDays`, and the digest items of deleted
 * deliveries. A pending row and an unread item stay. Gives the counts.
 */
export async function pruneNotify(db: Db, retention: NotifyConfig['retention'], now: Date): Promise<{ deliveries: number; inbox: number; digestItems: number }> {
  const deliveryCut = new Date(now.getTime() - retention.deliveryDays * DAY);
  const inboxCut = new Date(now.getTime() - retention.inboxReadDays * DAY);
  return db.transaction(async (tx) => {
    const gone = await tx
      .delete(deliveries)
      .where(and(inArray(deliveries.state, ['sent', 'failed', 'skipped']), lt(deliveries.createdAt, deliveryCut)))
      .returning({ id: deliveries.id });
    const items = await tx
      .delete(digestItems)
      .where(and(isNotNull(digestItems.deliveryId), lt(digestItems.createdAt, deliveryCut)))
      .returning({ id: digestItems.id });
    const read = await tx
      .delete(inbox)
      .where(and(isNotNull(inbox.readAt), lt(inbox.createdAt, inboxCut)))
      .returning({ id: inbox.id });
    return { deliveries: gone.length, inbox: read.length, digestItems: items.length };
  });
}

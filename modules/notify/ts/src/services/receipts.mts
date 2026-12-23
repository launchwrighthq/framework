// The push receipts: the later answer of APNs or FCM about a message that the push service took.
import type { Db } from '@launchwrighthq/db';
import type { Logger } from '@launchwrighthq/kernel';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import type { NotifyConfig } from '../config.mts';
import type { ChannelReceipt } from '../drivers/channel/contract.mts';
import { deliveries } from '../schema.mts';
import type { NotificationCatalog } from './catalog.mts';
import type { ChannelManager } from './channels.mts';
import { inTenantOf } from './deliveries.mts';
import { dropGoneAddress } from './gone-address.mts';
import type { Subscriptions } from './subscriptions.mts';

/** The ids of one receipt request. Expo takes 1,000 at most. */
const PAGE = 1000;
/** Expo keeps a receipt for about a day. */
const LIFETIME_MS = 86_400_000;

export interface ReceiptReaderDeps {
  db: () => Db;
  settings: NotifyConfig;
  catalog: NotificationCatalog;
  channels: ChannelManager;
  subscriptions: Subscriptions;
  log: () => Logger | undefined;
}

/** What one read did. */
export interface ReceiptsRead {
  /** Deliveries whose receipt was read. */
  read: number;
  /** Of `read`, the deliveries whose address was gone. */
  gone: number;
}

type SentRow = Pick<typeof deliveries.$inferSelect, 'id' | 'userId' | 'tenantId' | 'channel' | 'address' | 'providerId' | 'sentAt'>;

export class ReceiptReader {
  constructor(private readonly deps: ReceiptReaderDeps) {}

  /** The channels of the config and of the definitions whose driver has capability `receipts`. */
  channels(): string[] {
    const names = new Set([...Object.keys(this.deps.settings.drivers), ...this.deps.catalog.all().flatMap((d) => Object.keys(d.channels))]);
    return [...names].filter((name) => this.deps.channels.driver(name).supports('receipts'));
  }

  /**
   * Reads the receipts of the sent rows that are at least `receipts.minAgeMs` old and less than one
   * day. A receipt that is not ready stays for the next run. The update of `receipt_at` claims the
   * outcome, so a second replica that read the same receipt writes nothing.
   */
  async read(now: Date): Promise<ReceiptsRead> {
    const total: ReceiptsRead = { read: 0, gone: 0 };
    for (const channel of this.channels()) {
      let after: string | undefined;
      for (;;) {
        const rows = await this.page(channel, now, after);
        if (rows.length === 0) break;
        after = rows.at(-1)?.id;
        const receipts = await this.receiptsOf(channel, rows);
        if (receipts === undefined) break;
        const done = await this.settle(rows, receipts, now);
        total.read += done.read;
        total.gone += done.gone;
      }
    }
    return total;
  }

  private page(channel: string, now: Date, after: string | undefined): Promise<SentRow[]> {
    const oldest = new Date(now.getTime() - LIFETIME_MS);
    return this.deps
      .db()
      .select({ id: deliveries.id, userId: deliveries.userId, tenantId: deliveries.tenantId, channel: deliveries.channel, address: deliveries.address, providerId: deliveries.providerId, sentAt: deliveries.sentAt })
      .from(deliveries)
      .where(
        and(
          eq(deliveries.state, 'sent'),
          // The claim sets `available_at` past the send time, so this bound lets the index on state and time serve the read.
          gt(deliveries.availableAt, oldest),
          eq(deliveries.channel, channel),
          isNotNull(deliveries.providerId),
          isNull(deliveries.receiptAt),
          gt(deliveries.sentAt, oldest),
          lte(deliveries.sentAt, new Date(now.getTime() - this.deps.settings.receipts.minAgeMs)),
          after === undefined ? undefined : gt(deliveries.id, after),
        ),
      )
      .orderBy(asc(deliveries.id))
      .limit(PAGE);
  }

  /** The receipts by ticket id, or undefined when the service gave none. The next run asks again. */
  private async receiptsOf(channel: string, rows: SentRow[]): Promise<Map<string, ChannelReceipt> | undefined> {
    const answer = await this.deps.channels.driver(channel).receipts?.(rows.flatMap((r) => (r.providerId === null ? [] : [r.providerId])));
    if (answer !== undefined && 'receipts' in answer) return answer.receipts;
    this.deps.log()?.warn('notify.receipts.failed', { channel, reason: answer === undefined ? 'no receipts' : 'retry' in answer ? answer.reason : answer.permanent });
    return undefined;
  }

  private async settle(rows: SentRow[], receipts: Map<string, ChannelReceipt>, now: Date): Promise<ReceiptsRead> {
    const good = new Map<string | null, string[]>();
    const bad: Array<{ row: SentRow; failed: string; gone: boolean }> = [];
    for (const row of rows) {
      const receipt = receipts.get(row.providerId ?? '');
      if (receipt === undefined) continue;
      if ('ok' in receipt) good.set(row.tenantId, [...(good.get(row.tenantId) ?? []), row.id]);
      else bad.push({ row, failed: receipt.failed, gone: receipt.gone === true });
    }
    const done: ReceiptsRead = { read: 0, gone: 0 };
    for (const [tenantId, ids] of good) {
      const marked = await this.deps
        .db()
        .update(deliveries)
        .set({ receiptAt: now })
        .where(and(inArray(deliveries.id, ids), inTenantOf({ tenantId }), isNull(deliveries.receiptAt)))
        .returning({ id: deliveries.id });
      done.read += marked.length;
    }
    for (const { row, failed, gone } of bad) {
      if (!(await this.fail(row, `receipt ${failed}`, gone, now))) continue;
      done.read += 1;
      if (gone) done.gone += 1;
    }
    return done;
  }

  /** Notes a bad receipt on the row and drops a gone address. False when another replica did it first. */
  private async fail(row: SentRow, reason: string, gone: boolean, now: Date): Promise<boolean> {
    const mine = await this.deps.db().transaction(async (tx) => {
      const [claimed] = await tx
        .update(deliveries)
        .set({ receiptAt: now, lastError: reason })
        .where(and(eq(deliveries.id, row.id), inTenantOf(row), isNull(deliveries.receiptAt)))
        .returning({ id: deliveries.id });
      if (claimed !== undefined && gone) await dropGoneAddress(tx, this.deps, row, row.sentAt ?? undefined);
      return claimed !== undefined;
    });
    if (mine) this.deps.log()?.warn('notify.receipt.failed', { channel: row.channel, delivery: row.id, reason, gone });
    return mine;
  }
}

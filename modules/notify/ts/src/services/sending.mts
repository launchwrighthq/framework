// The send of one delivery row: the claim, the send budget, the channel call and the next step
// after the channel result.
import type { Db } from '@launchwrighthq/db';
import { errorCode, messageOf } from '@launchwrighthq/kernel';
import { backoffMs } from '@launchwrighthq/queue';
import { and, count, eq, gt, inArray, lte, min, ne } from 'drizzle-orm';
import type { NotifyConfig } from '../config.mts';
import type { ChannelMessage, ChannelResult } from '../drivers/channel/contract.mts';
import { deliveries } from '../schema.mts';
import { type DeliveryRow, inTenantOf } from './deliveries.mts';
import type { DeliveryWriter } from './delivery-writer.mts';
import { dropGoneAddress } from './gone-address.mts';
import { CAP_LOCK, lockKeys } from './locks.mts';
import type { NotifyDeps } from './notify-deps.mts';
import type { MessageRenderer } from './rendering.mts';
import type { Subscriptions } from './subscriptions.mts';

/** What `deliver()` did with one job. `skipped`: a stale job, or a renderer that gave null. */
export type DeliverOutcome = 'sent' | 'retry' | 'failed' | 'deferred' | 'waiting' | 'skipped';

export interface SenderDeps {
  settings: NotifyConfig;
  deps: NotifyDeps;
  subscriptions: Subscriptions;
  renderer: MessageRenderer;
  writer: DeliveryWriter;
}

/** Errors of a channel that a retry cannot fix: a bad address, an unknown driver, a missing optional package. */
const PERMANENT_CODES = new Set(['notify.channel.address', 'kernel.driver.unknown', 'notify.channel.peer']);

/** The lock key of the send budget of one user and channel, in lock class `notify.cap`. */
const budgetKey = (row: DeliveryRow): string => `budget:${row.userId}:${row.channel}`;

export class DeliverySender {
  constructor(private readonly parts: SenderDeps) {}

  private get db(): Db {
    return this.parts.deps.db();
  }

  /**
   * Sends one delivery row. `seq` is the job number of the row. A stale job, a row that is not
   * pending, or a row that is not due yet sends nothing.
   */
  async deliver(deliveryId: string, seq: number, now: Date): Promise<DeliverOutcome> {
    const { settings } = this.parts;
    const [row] = await this.db
      .update(deliveries)
      .set({ availableAt: new Date(now.getTime() + settings.leaseMs) })
      .where(and(eq(deliveries.id, deliveryId), eq(deliveries.state, 'pending'), eq(deliveries.seq, seq), lte(deliveries.availableAt, now)))
      .returning();
    if (!row) return this.notClaimed(deliveryId, seq, now);
    const freeAt = await this.reserve(row, now);
    if (freeAt) {
      await this.reschedule(row, freeAt, now);
      return 'deferred';
    }
    let message: ChannelMessage | null;
    try {
      message = await this.parts.renderer.render(row);
    } catch (err) {
      await this.fail(row, `render: ${errorCode(err)}`, false);
      this.parts.deps.log()?.warn('notify.render.failed', { type: row.type, channel: row.channel, delivery: row.id, error: messageOf(err) });
      // eslint-disable-next-line no-restricted-syntax -- fail() records the render error on the delivery row.
      return 'failed';
    }
    if (message === null) {
      // `sentAt: null` gives back the send budget that `reserve` took.
      await this.db
        .update(deliveries)
        .set({ state: 'skipped', sentAt: null, lastError: null })
        .where(and(eq(deliveries.id, row.id), inTenantOf(row), eq(deliveries.state, 'pending')));
      return 'skipped';
    }
    return this.settle(row, await this.send(row, message), now);
  }

  /** A row that the claim missed: gone, not pending, a stale job, or not due yet. */
  private async notClaimed(deliveryId: string, seq: number, now: Date): Promise<DeliverOutcome> {
    const [row] = await this.db.select().from(deliveries).where(eq(deliveries.id, deliveryId));
    if (!row || row.state !== 'pending' || row.seq !== seq) return 'skipped';
    // Not due yet: a quiet window, a retry time, or a claim of another worker.
    await this.reschedule(row, row.availableAt, now);
    return 'waiting';
  }

  private async send(row: DeliveryRow, message: ChannelMessage): Promise<ChannelResult> {
    try {
      return await this.parts.deps.channels.driver(row.channel).send({ userId: row.userId, tenantId: row.tenantId, address: row.address, locale: row.locale }, message);
    } catch (err) {
      const code = errorCode(err);
      return PERMANENT_CODES.has(code) ? { permanent: code } : { retry: null, reason: code };
    }
  }

  /** Acts on the channel result: sent, a retry at the time the channel names, or failed. */
  private async settle(row: DeliveryRow, result: ChannelResult, now: Date): Promise<DeliverOutcome> {
    if ('ok' in result) {
      await this.db
        .update(deliveries)
        .set({ state: 'sent', sentAt: now, providerId: result.id ?? null, lastError: null })
        .where(and(eq(deliveries.id, row.id), eq(deliveries.state, 'pending')));
      if (this.parts.deps.channels.driver(row.channel).supports('subscriptions')) await this.parts.subscriptions.touch(row.channel, row.address, now, { userId: row.userId });
      return 'sent';
    }
    if ('retry' in result) {
      // A paused provider took no send, so the row waits its turn and keeps its attempts.
      if (result.paused === true) {
        const pause = result.retry ?? backoffMs(1, this.parts.settings.backoff);
        await this.reschedule(row, new Date(now.getTime() + pause), now, { lastError: result.reason, sentAt: null });
        return 'retry';
      }
      const attempts = row.attempts + 1;
      if (attempts >= this.parts.settings.maxAttempts) {
        await this.fail(row, result.reason, false, attempts);
        return 'failed';
      }
      const wait = result.retry ?? backoffMs(attempts, this.parts.settings.backoff);
      await this.reschedule(row, new Date(now.getTime() + wait), now, { attempts, lastError: result.reason, sentAt: null });
      return 'retry';
    }
    await this.fail(row, result.permanent, result.gone === true);
    return 'failed';
  }

  /**
   * Takes one send of the budget of the row's user and channel. Under the `notify.cap` lock of the
   * user and channel, it counts the sent rows and the claimed rows of the window, and marks this row
   * claimed (`sent_at` set while `pending`). Returns when the budget frees, or null when the send fits.
   */
  private async reserve(row: DeliveryRow, now: Date): Promise<Date | null> {
    const b = this.parts.settings.budget.channels[row.channel] ?? this.parts.settings.budget;
    const since = new Date(now.getTime() - b.windowMs);
    return this.db.transaction(async (tx) => {
      await lockKeys(tx, CAP_LOCK, [budgetKey(row)]);
      const [r] = await tx
        .select({ n: count(), oldest: min(deliveries.sentAt) })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.userId, row.userId),
            eq(deliveries.channel, row.channel),
            inArray(deliveries.state, ['sent', 'pending']),
            ne(deliveries.id, row.id),
            gt(deliveries.sentAt, since),
          ),
        );
      if (r && Number(r.n) >= b.limit) {
        const oldest = r.oldest ? new Date(r.oldest).getTime() : now.getTime();
        return new Date(Math.max(now.getTime() + 1000, oldest + b.windowMs));
      }
      await tx.update(deliveries).set({ sentAt: now }).where(and(eq(deliveries.id, row.id), eq(deliveries.state, 'pending')));
      return null;
    });
  }

  /** Moves a pending row to `at` with the next job number, and adds that job. A retry gives back its budget claim (`sentAt: null`). */
  private async reschedule(row: DeliveryRow, at: Date, now: Date, patch: { attempts?: number; lastError?: string; sentAt?: null } = {}): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [moved] = await tx
        .update(deliveries)
        .set({ seq: row.seq + 1, availableAt: at, ...patch })
        .where(and(eq(deliveries.id, row.id), eq(deliveries.seq, row.seq), eq(deliveries.state, 'pending')))
        .returning({ id: deliveries.id });
      if (moved) await this.parts.writer.dispatch(tx, row.id, row.seq + 1, at, row.tenantId, now);
    });
  }

  /** Marks a row failed. A `gone` address of a subscription channel is deleted, and `notify.address_gone` is written. */
  private async fail(row: DeliveryRow, reason: string, gone: boolean, attempts = row.attempts): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(deliveries)
        .set({ state: 'failed', lastError: reason, attempts, sentAt: null })
        .where(and(eq(deliveries.id, row.id), eq(deliveries.state, 'pending')));
      if (gone) await dropGoneAddress(tx, { channels: this.parts.deps.channels, subscriptions: this.parts.subscriptions }, row);
    });
    this.parts.deps.log()?.warn('notify.delivery.failed', { type: row.type, channel: row.channel, delivery: row.id, reason, gone });
  }
}
